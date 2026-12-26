// Minimal client for any OpenAI-compatible chat completions API
// (Gemini's OpenAI endpoint by default; Groq and OpenRouter work the same way).
// Every call has a hard timeout, so a slow provider can never hold anything up.

export class LlmError extends Error {}

// Thinking models (Gemini 3.x can't switch thinking off) spend part of
// max_tokens on hidden reasoning before writing the answer. Each caller asks
// for the tokens its ANSWER needs; `thinkingTokens` is added on top, so the
// visible reply isn't cut short.
export function createLlm({ baseUrl, apiKey, model, reasoningEffort, thinkingTokens = 0, fetchImpl = fetch }) {
  const enabled = Boolean(apiKey);

  async function complete({ system, user, maxTokens = 120, temperature = 0.2, timeoutMs = 4000 }) {
    if (!enabled) throw new LlmError('LLM disabled (no LLM_API_KEY)');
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
    if (!res.ok) throw new LlmError(`LLM HTTP ${res.status}`);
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

  return { enabled, model, complete };
}
