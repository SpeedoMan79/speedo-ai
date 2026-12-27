import cors from 'cors';
import { createHash, timingSafeEqual } from 'node:crypto';

const MINUTE = 60_000;
const LIMITS = {
  requestsPerMinute: 15,
  failedPasscodes: 5,
  lockoutMs: 15 * MINUTE,
  chatMessage: 8_000,    // characters in one Chat message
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
    allowedHeaders: ['Content-Type', 'X-App-Passcode'],
    maxAge: 600,
  })(req, res, next);
}

/* ---------- IP rate limiting (in memory, resets on restart) ---------- */

const requests = new Map(); // ip -> { count, resetAt }
const failures = new Map(); // ip -> { count, resetAt }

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
  for (const map of [requests, failures]) {
    for (const ip of map.keys()) current(map, ip);
  }
}, 5 * MINUTE).unref();

export function rateLimit(req, res, next) {
  const entry = hit(requests, req.ip, MINUTE);
  if (entry.count > LIMITS.requestsPerMinute) {
    return tooMany(res, entry.resetAt, 'Too many messages. Wait a minute and try again.');
  }
  next();
}

/* ---------- Passcode ---------- */

// Hashing gives equal lengths, so the comparison takes constant time
const digest = (text) => createHash('sha256').update(text, 'utf8').digest();

export function requirePasscode(req, res, next) {
  const locked = current(failures, req.ip);
  if (locked && locked.count >= LIMITS.failedPasscodes) {
    return tooMany(res, locked.resetAt, 'Too many wrong passcodes. Try again later.');
  }
  const expected = process.env.APP_PASSCODE;
  const given = req.get('x-app-passcode') || '';
  if (!expected || !given || !timingSafeEqual(digest(given), digest(expected))) {
    if (given) hit(failures, req.ip, LIMITS.lockoutMs);
    return fail(res, 401, 'wrong_passcode', 'Enter the correct app passcode.');
  }
  failures.delete(req.ip);
  next();
}

/* ---------- Chat request validation ---------- */

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function validateChat(req, res, next) {
  if (!req.is('application/json') || !isObject(req.body)) {
    return fail(res, 400, 'bad_request', 'Send the request as a JSON object.');
  }
  const { mode, messages } = req.body;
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

  req.chat = { mode, messages: recent };
  next();
}
