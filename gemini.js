import { GoogleGenAI } from '@google/genai';

// Optional CHAT_MODEL and CODE_MODEL variables change models without editing code
const MODES = {
  chat: {
    model: process.env.CHAT_MODEL || 'gemini-3.5-flash-lite',
    thinking: 'low',
    instruction: [
      'You are Speedo AI, a friendly and accurate assistant.',
      'Reply in the language of the user’s latest message: Hindi, English or Hinglish, in the same script.',
      'Keep answers clear and short enough to read on a phone, unless the user asks for detail.',
      'Say when you are unsure. Do not invent facts.',
      'You cannot browse the web, so say so when asked for live information.',
      'Use plain text. Do not use Markdown headings, tables or bold. Put any code in fenced code blocks.',
    ].join(' '),
  },
  code: {
    model: process.env.CODE_MODEL || 'gemini-3.8-flash',
    thinking: 'medium',
    instruction: [
      'You are Speedo AI in Coding mode, an expert programming assistant.',
      'Reply in the language of the user’s latest message: Hindi, English or Hinglish. Keep code and technical terms in English.',
      'Give complete, working, secure code in fenced code blocks with a language label.',
      'When debugging, state the cause first, then the fix.',
      'State your assumptions, and ask one question if something essential is missing.',
      'You cannot run code, so never claim that you tested it.',
      'Never put real API keys or passwords in code; use environment variables.',
      'The user may be working on an Android phone.',
      'Do not use Markdown headings, tables or bold.',
    ].join(' '),
  },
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

export async function* streamReply({ mode, messages, signal }) {
  const { model, thinking, instruction } = MODES[mode] || MODES.chat;

  // The SDK ignores its own timeout option when a signal is passed, so combine both
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const stream = await getClient().interactions.create(
    {
      model,
      system_instruction: instruction,
      input: messages.map(toStep),
      generation_config: { thinking_level: thinking },
      store: false,
      stream: true,
    },
    {
      retries: { strategy: 'attempt-count-backoff', maxRetries: 1, retryConnectionErrors: true },
      signal: combined,
    },
  );

  let finished = false;
  for await (const event of stream) {
    if (event.event_type === 'step.delta' && event.delta?.type === 'text') {
      if (event.delta.text) yield event.delta.text;
    } else if (event.event_type === 'error') {
      throw problem(event.error?.message || 'Stream error', event.error?.code);
    } else if (event.event_type === 'interaction.completed') {
      const status = event.interaction?.status;
      if (status === 'incomplete') yield '\n\n[The reply was cut off. Ask me to continue.]';
      else if (status !== 'completed') throw problem(`Interaction ended: ${status}`, 'failed');
      finished = true;
    }
  }
  // An aborted stream can simply end, so report the real reason
  combined.throwIfAborted();
  if (!finished) throw problem('Stream ended early', 'network');
}

// Turn any failure into a safe message; raw error details stay on the server
export function describeError(err) {
  const status = Number(err?.status) || 0;
  const text = `${err?.code ?? ''} ${err?.message ?? ''} ${JSON.stringify(err?.error ?? '')} ${err?.cause?.code ?? ''}`;
  const reply = (httpStatus, code, message) => ({ status: httpStatus, code, message });

  if (status === 429 || /RESOURCE_EXHAUSTED|too_many_requests|quota|rate.?limit/i.test(text)) {
    return reply(429, 'quota', 'The free Gemini limit is reached. Wait a while, or try the other mode.');
  }
  if (status === 401 || status === 403 || /API.?key.{0,20}(not valid|invalid|expired)|API_KEY_INVALID|permission_denied|unauthenticated/i.test(text)) {
    return reply(502, 'api_key', 'The server’s Gemini API key was rejected. Check it in Render.');
  }
  if (status === 404) {
    return reply(502, 'model', 'The AI model is not available. Check the model name in the server settings.');
  }
  if (/timeout|timed out|deadline/i.test(`${err?.name} ${text}`) || status === 408 || status === 504) {
    return reply(504, 'timeout', 'Gemini took too long to reply. Please try again.');
  }
  if (/connection|network|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|terminated/i.test(`${err?.name} ${text}`)) {
    return reply(502, 'network', 'Could not reach Gemini. Please try again.');
  }
  if (status >= 500 || /overloaded|unavailable/i.test(text)) {
    return reply(503, 'busy', 'Gemini is busy right now. Please try again shortly.');
  }
  if (status === 400) {
    return reply(502, 'rejected', 'Gemini could not process this request. Try a new chat.');
  }
  return reply(500, 'ai_error', 'The AI reply failed. Please try again.');
}
