import cors from 'cors';

const MINUTE = 60_000;
const LIMITS = {
  requestsPerMinute: 15,
  chatMessage: 24_000,    // characters in one Chat message
  codeMessage: 24_000,   // characters in one Coding message
  history: 60_000,       // total characters sent to Gemini
  historyMessages: 20,   // recent messages sent to Gemini
  receivedMessages: 200, // largest list accepted at all
};

// Every error has the same shape and reveals no internal details
function fail(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

/* ---------- CORS ---------- */

// Extra websites allowed to call the API, comma separated. Normally empty.
const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

export function corsGuard(req, res, next) {
  const origin = req.get('origin');
  const sameOrigin = origin === `${req.protocol}://${req.get('host')}`;
  if (origin && !sameOrigin && !extraOrigins.includes(origin)) {
    return fail(res, 403, 'origin_blocked', 'This website is not allowed to use the API.');
  }
  return cors({
    origin: origin || false,
    methods: ['POST'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    maxAge: 600,
  })(req, res, next);
}

/* ---------- IP rate limiting (in memory, resets on restart) ---------- */

const requests = new Map(); // ip -> { count, resetAt }

function current(map, ip) {
  const entry = map.get(ip);
  if (entry && entry.resetAt > Date.now()) return entry;
  map.delete(ip);
  return null;
}

function hit(map, ip, windowMs) {
  const entry = current(map, ip) || { count: 0, resetAt: Date.now() + windowMs };
  entry.count += 1;
  map.set(ip, entry);
  return entry;
}

function tooMany(res, resetAt, message) {
  res.set('Retry-After', String(Math.ceil((resetAt - Date.now()) / 1000)));
  return fail(res, 429, 'rate_limited', message);
}

// Remove expired entries so memory does not keep growing
setInterval(() => {
  for (const map of [requests]) {
    for (const ip of map.keys()) current(map, ip);
  }
}, 5 * MINUTE).unref();

export function rateLimit(req, res, next) {
  const entry = hit(requests, clientIp(req), MINUTE);
  if (entry.count > LIMITS.requestsPerMinute) {
    return tooMany(res, entry.resetAt, 'Too many messages. Wait a minute and try again.');
  }
  next();
}

// Render sits behind Cloudflare, which sets this header
export const clientIp = (req) => req.get('cf-connecting-ip') || req.ip;

/* ---------- Chat request validation ---------- */

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function validateChat(req, res, next) {
  if (!req.is('application/json') || !isObject(req.body)) {
    return fail(res, 400, 'bad_request', 'Send the request as a JSON object.');
  }
  const { mode, messages, model = 'fast' } = req.body;
  if (!['fast', 'pro', 'max'].includes(model)) {
    return fail(res, 400, 'bad_model', 'Unknown model.');
  }
  if (mode !== 'chat' && mode !== 'code') {
    return fail(res, 400, 'bad_mode', 'Mode must be "chat" or "code".');
  }
  if (!Array.isArray(messages) || !messages.length || messages.length > LIMITS.receivedMessages) {
    return fail(res, 400, 'bad_messages', 'The message list is empty or too long.');
  }

  const clean = [];
  for (const m of messages) {
    if (!isObject(m) || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
      return fail(res, 400, 'bad_messages', 'A message has an invalid format.');
    }
    const content = m.content.replaceAll('\u0000', '');
    if (!content.trim()) {
      return fail(res, 400, 'bad_messages', 'Messages cannot be empty.');
    }
    clean.push({ role: m.role, content });
  }

  const latest = clean.at(-1);
  if (latest.role !== 'user') {
    return fail(res, 400, 'bad_messages', 'The last message must be from the user.');
  }
  const max = mode === 'code' ? LIMITS.codeMessage : LIMITS.chatMessage;
  if (latest.content.length > max) {
    return fail(res, 413, 'message_too_long', `Keep your message under ${max} characters.`);
  }

  // Keep the newest messages that fit; older context is dropped
  const recent = [];
  let total = 0;
  for (let i = clean.length - 1; i >= 0 && recent.length < LIMITS.historyMessages; i--) {
    total += clean[i].content.length;
    if (total > LIMITS.history) break;
    recent.unshift(clean[i]);
  }
  while (recent[0].role !== 'user') recent.shift();

  const { files = [] } = req.body;
  const types = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain'];
  if (!Array.isArray(files) || files.length > 3 || !files.every((f) => isObject(f) && types.includes(f.mime)
      && typeof f.name === 'string' && typeof f.data === 'string' && /^[A-Za-z0-9+/]+=*$/.test(f.data))
      || files.reduce((n, f) => n + f.data.length, 0) > 7_000_000) {
    return fail(res, 400, 'bad_file', 'Only images, PDF, TXT or MD up to 5 MB.');
  }
  req.chat = { mode, tier: model, messages: recent, files };
  next();
}
