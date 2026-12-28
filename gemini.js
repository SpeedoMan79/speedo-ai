// Gemini adapter: everything specific to Google's API lives in this file
import { GoogleGenAI } from '@google/genai';

export const missingConfig = () => (process.env.GEMINI_API_KEY ? [] : ['GEMINI_API_KEY']);

// Optional FAST_MODEL, PRO_MODEL and MAX_MODEL variables change models without editing code
const MODELS = {
  fast: { model: process.env.FAST_MODEL || 'gemini-3.5-flash-lite', thinking: 'low' },
  pro: { model: process.env.PRO_MODEL || 'gemini-3.8-flash', thinking: 'medium' },
  max: { model: process.env.MAX_MODEL || 'gemini-3.8-flash', thinking: 'high' },
};

const TIMEOUT_MS = 110_000; // below the 120 s limit in server.js

let client;
const getClient = () => (client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

// Stateless history (store: false), rebuilt from visible text only. The server
// contract carries no thought steps or other SDK-returned steps, so none are replayed.
const toStep = ({ role, content }) => ({
  type: role === 'user' ? 'user_input' : 'model_output',
  content: [{ type: 'text', text: content }],
});

const problem = (message, code, status) => Object.assign(new Error(message), { code, status });

export async function* stream({ tier, model: chosen, thinking: level, temperature, maxTokens, files = [], instruction, cutOffNote, messages, signal }) {
  const base = MODELS[tier] || MODELS.fast;
  const model = chosen || base.model;
  const thinking = level || base.thinking;

  // The SDK ignores its own timeout option when a signal is passed, so combine both
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const input = messages.map(toStep);
  for (const f of files) {
    input.at(-1).content.push(f.mime === 'text/plain'
      ? { type: 'text', text: `File ${f.name}:\n${Buffer.from(f.data, 'base64').toString('utf8').slice(0, 60_000)}` }
      : { type: f.mime === 'application/pdf' ? 'document' : 'image', mime_type: f.mime, data: f.data });
  }

  const events = await getClient().interactions.create(
    {
      model,
      system_instruction: instruction,
      input,
      generation_config: {
        thinking_level: thinking,
        ...(temperature != null && { temperature }),
        ...(maxTokens && { max_output_tokens: maxTokens }),
      },
      store: false,
      stream: true,
    },
    {
      retries: { strategy: 'attempt-count-backoff', maxRetries: 1, retryConnectionErrors: true },
      signal: combined,
    },
  );

  let finished = false;
  for await (const event of events) {
    if (event.event_type === 'step.delta' && event.delta?.type === 'text') {
      if (event.delta.text) yield event.delta.text;
    } else if (event.event_type === 'error') {
      throw problem(event.error?.message || 'Stream error', event.error?.code);
    } else if (event.event_type === 'interaction.completed') {
      const status = event.interaction?.status;
      if (status === 'incomplete') yield cutOffNote;
      else if (status !== 'completed') throw problem(`Interaction ended: ${status}`, 'failed');
      finished = true;
    }
  }
  // An aborted stream can simply end, so report the real reason
  combined.throwIfAborted();
  if (!finished) throw problem('Stream ended early', 'network');
}

// Map Gemini and SDK failures to the neutral error kinds in ai.js
export function classify(err) {
  const status = Number(err?.status) || 0;
  const text = `${err?.code ?? ''} ${err?.message ?? ''} ${JSON.stringify(err?.error ?? '')} ${err?.cause?.code ?? ''}`;

  if (status === 429 || /RESOURCE_EXHAUSTED|too_many_requests|quota|rate.?limit/i.test(text)) return 'quota';
  if (status === 401 || status === 403 || /API.?key.{0,20}(not valid|invalid|expired)|API_KEY_INVALID|permission_denied|unauthenticated/i.test(text)) return 'api_key';
  if (status === 404) return 'model';
  if (/timeout|timed out|deadline/i.test(`${err?.name} ${text}`) || status === 408 || status === 504) return 'timeout';
  if (/connection|network|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|terminated/i.test(`${err?.name} ${text}`)) return 'network';
  if (status >= 500 || /overloaded|unavailable/i.test(text)) return 'busy';
  if (status === 400) return 'rejected';
  return 'ai_error';
}
