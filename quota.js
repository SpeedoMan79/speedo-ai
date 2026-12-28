import { query } from './db.js';

export const LIMITS = { free: 100, pro: 200, max: 500 }; // messages per day, per user
const ALLOWED = { free: ['fast'], pro: ['fast', 'pro'], max: ['fast', 'pro', 'max'] };

export function checkModel(req, res, next) {
  if (!(ALLOWED[req.user.plan] ?? ALLOWED.free).includes(req.chat.tier)) {
    return res.status(403).json({ error: { code: 'plan_required', message: 'Ye model aapke plan me nahi hai.' } });
  }
  next();
}

const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

// Counts one message; refuses when today's limit is used up
export async function useQuota(req, res, next) {
  const limit = req.user.daily_limit ?? LIMITS[req.user.plan] ?? LIMITS.free;
  const cap = (await query(`SELECT COALESCE((SELECT value::int FROM app_settings WHERE key = 'app_limit'), 0) AS cap,
    COALESCE((SELECT sum(count) FROM usage WHERE day = ${TODAY}), 0)::int AS total`)).rows[0];
  if (cap.cap > 0 && cap.total >= cap.cap) {
    return res.status(429).json({ error: { code: 'app_limit', message: 'Aaj app ki total limit poori ho gayi. Kal try karein.' } });
  }
  const result = await query(
    `INSERT INTO usage (user_id, day, count) VALUES ($1, ${TODAY}, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET count = usage.count + 1 WHERE usage.count < $2
     RETURNING count`, [req.user.id, limit]);
  if (!result.rowCount) {
    return res.status(429).json({ error: { code: 'daily_limit', message: `Aaj ki ${limit} messages ki limit poori ho gayi. Kal phir try karein.` } });
  }
  next();
}

// Gives the message back if the AI produced nothing
export const refund = (userId) =>
  query(`UPDATE usage SET count = count - 1 WHERE user_id = $1 AND day = ${TODAY} AND count > 0`, [userId])
    .catch((err) => console.error('Refund failed:', err.message));
