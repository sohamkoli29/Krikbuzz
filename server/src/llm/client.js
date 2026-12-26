// Minimal client for any OpenAI-compatible chat completions API
// (Gemini's OpenAI endpoint by default; Groq and OpenRouter work the same way).
// Every call has a hard timeout, so a slow provider can never hold anything up.

export class LlmError extends Error {}

// Thinking models (Gemini 3.x can't switch thinking off) spend part of
// max_tokens on hidden reasoning before writing the answer. Each caller asks
// for the tokens its ANSWER needs; `thinkingTokens` is added on top, so the
// visible reply isn't cut short.
//
// Rate limits: after an HTTP 429 the provider has said "stop". Calling again
// every 2 s only earns more 429s (and can keep the quota from recovering),
// so every feature pauses: complete() fails at once, without a request, until
// the cooldown ends. The cooldown is the provider's Retry-After (header, or
// Gemini's retryDelay in the body) when it gives one, otherwise 1 min,
// doubling on each 429 in a row up to 15 min. One success resets it.
// Callers already fall back to template / rule text on any failure.
const BASE_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 15 * 60_000;

function retryAfterMs(res, body) {
  const header = Number(res.headers?.get?.('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const text = JSON.stringify(body ?? '');
  const m = text.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  return m ? Number(m[1]) * 1000 : null;
}

export function createLlm({ baseUrl, apiKey, model, reasoningEffort, thinkingTokens = 0, fetchImpl = fetch, now = Date.now, log = console }) {
  const enabled = Boolean(apiKey);
  let pausedUntil = 0;
  let strikes = 0; // 429s in a row

  async function complete({ system, user, maxTokens = 120, temperature = 0.2, timeoutMs = 4000 }) {
    if (!enabled) throw new LlmError('LLM disabled (no LLM_API_KEY)');
    if (now() < pausedUntil) {
      throw new LlmError(`LLM paused after a rate limit, ${Math.ceil((pausedUntil - now()) / 1000)} s left`);
    }
    const body = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      max_tokens: maxTokens + (reasoningEffort && reasoningEffort !== 'none' ? thinkingTokens : 0),
      temperature,
    };
    if (reasoningEffort) body.reasoning_effort = reasoningEffort;
    let res;
    try {
      res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new LlmError(err.name === 'TimeoutError' ? `LLM timeout after ${timeoutMs} ms` : `LLM network error: ${err.message}`);
    }
    if (res.status === 429) {
      const body = await res.json().catch(() => null);
      strikes += 1;
      const wait = Math.min(MAX_COOLDOWN_MS, retryAfterMs(res, body) ?? BASE_COOLDOWN_MS * 2 ** (strikes - 1));
      pausedUntil = now() + wait;
      log.warn?.(`[ai] rate limited (429): pausing all AI calls for ${Math.round(wait / 1000)} s, code fallbacks in use`);
      throw new LlmError('LLM HTTP 429');
    }
    if (!res.ok) throw new LlmError(`LLM HTTP ${res.status}`);
    strikes = 0;
    const json = await res.json().catch(() => null);
    const choice = json?.choices?.[0];
    const text = choice?.message?.content;
    // A reply that hit the token limit is a fragment ("Mumbai Mavericks"):
    // it may contain no wrong number, so the grounding guard would pass it.
    // Treat it as a failure; every caller then uses its code/template text.
    if (choice?.finish_reason === 'length') throw new LlmError('LLM reply was cut off (finish_reason: length)');
    if (typeof text !== 'string' || !text.trim()) throw new LlmError('LLM returned no text');
    return text.trim();
  }

  return {
    enabled,
    model,
    complete,
    // false while paused after a 429, so optional AI (commentary) can skip quietly
    available: () => enabled && now() >= pausedUntil,
  };
}
