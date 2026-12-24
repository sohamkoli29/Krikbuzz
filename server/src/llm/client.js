// Minimal client for any OpenAI-compatible chat completions API
// (Gemini's OpenAI endpoint by default; Groq and OpenRouter work the same way).
// Every call has a hard timeout, so a slow provider can never hold anything up.

export class LlmError extends Error {}

export function createLlm({ baseUrl, apiKey, model, reasoningEffort, fetchImpl = fetch }) {
  const enabled = Boolean(apiKey);

  async function complete({ system, user, maxTokens = 120, temperature = 0.2, timeoutMs = 4000 }) {
    if (!enabled) throw new LlmError('LLM disabled (no LLM_API_KEY)');
    const body = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      max_tokens: maxTokens,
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
    const text = json?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new LlmError('LLM returned no text');
    return text.trim();
  }

  return { enabled, model, complete };
}
