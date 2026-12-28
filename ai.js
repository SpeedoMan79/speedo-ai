// Provider-independent AI layer. Routes and storage talk only to this file.
import * as gemini from './gemini.js';

// An adapter exports: missingConfig(), stream(request) and classify(err)
const PROVIDERS = { gemini };
const providerName = process.env.AI_PROVIDER || 'gemini';
const provider = Object.hasOwn(PROVIDERS, providerName) ? PROVIDERS[providerName] : null;

const INSTRUCTIONS = {
  chat: [
      'You are Speedo AI, a friendly and accurate assistant.',
      'Reply in the language of the user’s latest message: Hindi, English or Hinglish, in the same script.',
      'Keep answers clear and short enough to read on a phone, unless the user asks for detail.',
      'Say when you are unsure. Do not invent facts.',
      'For coding questions, give complete, secure code, state the cause before the fix, and never claim you tested it.',
      'You cannot browse the web, so say so when asked for live information.',
      'Format with Markdown. Put code in fenced blocks with a language label.',
    ].join(' '),
  code: [
      'You are Speedo AI in Coding mode, an expert programming assistant.',
      'Reply in the language of the user’s latest message: Hindi, English or Hinglish. Keep code and technical terms in English.',
      'Give complete, working, secure code in fenced code blocks with a language label.',
      'When debugging, state the cause first, then the fix.',
      'State your assumptions, and ask one question if something essential is missing.',
      'You cannot run code, so never claim that you tested it.',
      'Never put real API keys or passwords in code; use environment variables.',
      'The user may be working on an Android phone.',
      'Format with Markdown.',
    ].join(' '),
};
const CUT_OFF_NOTE = '\n\n[The reply was cut off. Ask me to continue.]';

// Returns a list of problems that should stop the server from starting
export function configProblems() {
  if (!provider) return [`Unknown AI_PROVIDER: ${providerName}`];
  return provider.missingConfig().map((name) => `Missing environment variable: ${name}`);
}

// messages: [{ role: 'user' | 'assistant', content: string }]; yields text strings
export function streamReply({ mode, tier, messages, signal, extra = '', cfg = {}, files = [] }) {
  const kind = mode === 'code' ? 'code' : 'chat';
  return provider.stream({
    tier, messages, signal, files,
    instruction: (cfg.prompt || INSTRUCTIONS[kind]) + extra,
    model: cfg.model, thinking: cfg.thinking,
    temperature: cfg.temperature, maxTokens: cfg.max_tokens,
    cutOffNote: CUT_OFF_NOTE,
  });
}

const ERRORS = {
  quota: [429, 'The AI usage limit is reached. Wait a while, or try the other mode.'],
  api_key: [502, 'The server’s AI key was rejected. Check it in Render.'],
  model: [502, 'The AI model is not available. Check the model name in the server settings.'],
  timeout: [504, 'The AI took too long to reply. Please try again.'],
  network: [502, 'Could not reach the AI service. Please try again.'],
  busy: [503, 'The AI service is busy right now. Please try again shortly.'],
  rejected: [502, 'The AI service could not process this request. Try a new chat.'],
  ai_error: [500, 'The AI reply failed. Please try again.'],
};

export function describeError(err) {
  const found = provider.classify(err);
  const code = Object.hasOwn(ERRORS, found) ? found : 'ai_error';
  const [status, message] = ERRORS[code];
  return { status, code, message };
}
