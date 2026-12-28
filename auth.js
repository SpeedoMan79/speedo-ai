import { Router, json } from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { query } from './db.js';
import { rateLimit, clientIp } from './security.js';

const SESSION = '__Host-speedo';
const NONCE = '__Host-speedo-nonce';
const DAYS = 30;
const google = new OAuth2Client();

const admins = () => (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean);
const sha = (v) => createHash('sha256').update(v).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });

function cookie(req, name) {
  for (const part of (req.get('cookie') || '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
}
const cookieOptions = (maxAge) => ({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge });

// State-changing requests must come from this site's own pages
export function requireSameOrigin(req, res, next) {
  if (req.get('origin') !== `${req.protocol}://${req.get('host')}`) {
    return fail(res, 403, 'origin_blocked', 'This request did not come from the app.');
  }
  next();
}

// Checked on EVERY request, so removing an email from ADMIN_EMAILS revokes access
export async function requireUser(req, res, next) {
  const token = cookie(req, SESSION);
  const found = /^[\w-]{43}$/.test(token) && (await query(
    `SELECT u.id, u.email, u.name, u.role, u.custom_instruction, u.custom_off, u.daily_limit, u.own_instruction, CASE WHEN u.plan_expires_at <= now() THEN 'free' ELSE u.plan END AS plan, s.csrf_token, s.token_hash
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'`,
    [sha(token)])).rows[0];
  if (!found) return fail(res, 401, 'signed_out', 'Please sign in.');
  req.user = found;
  next();
}

// Use after requireUser. Removing an email from ADMIN_EMAILS revokes admin access
export function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin' || !admins().includes(req.user.email)) {
    return fail(res, 403, 'not_allowed', 'This account does not have access.');
  }
  next();
}

export function requireCsrf(req, res, next) {
  const given = req.get('x-csrf-token') || '';
  if (!given || !same(given, req.user.csrf_token)) {
    return fail(res, 403, 'bad_csrf', 'Reload the page and try again.');
  }
  next();
}

// A cap across all visitors, which works even if IP detection is wrong
let windowStart = 0, attempts = 0;
function loginCap(req, res, next) {
  if (Date.now() - windowStart > 60_000) { windowStart = Date.now(); attempts = 0; }
  if (++attempts > 30) return fail(res, 429, 'rate_limited', 'Too many sign-in attempts. Wait a minute.');
  next();
}

export const authRoutes = Router();

authRoutes.get('/config', (req, res) => {
  let nonce = cookie(req, NONCE);
  if (!/^[\w-]{43}$/.test(nonce)) nonce = random();
  res.cookie(NONCE, nonce, cookieOptions(3_600_000));
  res.set('Cache-Control', 'no-store').json({ googleClientId: process.env.GOOGLE_CLIENT_ID, nonce });
});

authRoutes.post('/auth/google', rateLimit, loginCap, requireSameOrigin, json({ limit: '16kb' }), async (req, res) => {
  const credential = req.body?.credential;
  let claims;
  try {
    if (typeof credential !== 'string') throw new Error('no credential');
    const ticket = await google.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
    claims = ticket.getPayload();
    const nonce = cookie(req, NONCE);
    if (!nonce || !claims.nonce || !same(claims.nonce, nonce)) throw new Error('nonce mismatch');
  } catch (err) {
    console.warn('Sign-in rejected:', err.message.split(':')[0]);
    return fail(res, 401, 'bad_token', 'Google sign-in could not be verified. Reload and try again.');
  }
  const email = String(claims.email || '').toLowerCase();
  if (claims.email_verified !== true) {
    return fail(res, 403, 'not_allowed', 'This account does not have access.');
  }
  // The row is tied to Google's permanent account ID, not only the email
  const user = (await query(
    `INSERT INTO users (google_sub, email, name, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_sub) DO UPDATE SET email = $2, name = $3, role = $4, last_login_at = now()
     RETURNING id, status`,
    [claims.sub, email, String(claims.name || ''), admins().includes(email) ? 'admin' : 'user']).catch((err) => {
      if (err.code === '23505') return { rows: [] }; // same email, different Google account
      throw err;
    })).rows[0];
  if (!user || user.status !== 'active') return fail(res, 403, 'not_allowed', 'This account does not have access.');

  const token = random();
  await query(`INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at)
               VALUES ($1, $2, $3, now() + interval '${DAYS} days')`, [sha(token), user.id, random()]);
  res.cookie(SESSION, token, cookieOptions(DAYS * 86_400_000));
  res.clearCookie(NONCE, cookieOptions());
  res.json({ ok: true });
});

authRoutes.get('/auth/me', requireUser, async (req, res) => {
  const today = (await query("SELECT count FROM usage WHERE user_id = $1 AND day = (now() AT TIME ZONE 'Asia/Kolkata')::date", [req.user.id])).rows[0]?.count || 0;
  const notice = (await query("SELECT value FROM app_settings WHERE key = 'announcement'")).rows[0]?.value || '';
  const { email, name, role, plan, csrf_token: csrfToken } = req.user;
  res.set('Cache-Control', 'no-store').json({ user: { email, name, role, plan, used: today, limit: req.user.daily_limit }, notice, csrfToken });
});

authRoutes.post('/auth/logout', requireSameOrigin, requireUser, requireCsrf, async (req, res) => {
  await query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [req.user.token_hash]);
  res.clearCookie(SESSION, cookieOptions());
  res.json({ ok: true });
});

// Use this once on Render to confirm which address the rate limiter sees
authRoutes.get('/admin/ip', requireUser, requireAdmin, (req, res) => {
  res.json({
    usedForLimits: clientIp(req),
    expressIp: req.ip,
    cfConnectingIp: req.get('cf-connecting-ip') || null,
    forwardedFor: req.get('x-forwarded-for') || null,
  });
});
