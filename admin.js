import { Router, json } from 'express';
import { query } from './db.js';
import { requireUser, requireAdmin, requireSameOrigin, requireCsrf } from './auth.js';

export const adminRoutes = Router();
const read = [requireUser, requireAdmin];
const write = [requireSameOrigin, requireUser, requireAdmin, requireCsrf, json({ limit: '4kb' })];
const bad = (res, message = 'Invalid request.') => res.status(400).json({ error: { code: 'bad_request', message } });
const userId = (req) => (/^[1-9]\d{0,8}$/.test(req.params.id) ? Number(req.params.id) : null);

adminRoutes.get('/admin/users', ...read, async (req, res) => {
  const { rows } = await query(`
    SELECT u.id, u.email, u.name, u.role, u.status, u.plan, u.plan_expires_at, u.last_login_at, u.custom_instruction, u.custom_off, u.daily_limit,
      (SELECT count(*)::int FROM chats c WHERE c.user_id = u.id) AS chats,
      COALESCE((SELECT count FROM usage g WHERE g.user_id = u.id AND g.day = (now() AT TIME ZONE 'Asia/Kolkata')::date), 0) AS today
    FROM users u ORDER BY u.last_login_at DESC`);
  res.set('Cache-Control', 'no-store').json({ users: rows });
});

adminRoutes.get('/admin/users/:id/chats', ...read, async (req, res) => {
  const id = userId(req);
  if (!id) return bad(res);
  const { rows } = await query('SELECT mode, title, msgs, updated_at FROM chats WHERE user_id = $1 ORDER BY updated_at DESC', [id]);
  res.set('Cache-Control', 'no-store').json({ chats: rows });
});

// until: null means no end date
adminRoutes.post('/admin/users/:id/plan', ...write, async (req, res) => {
  const id = userId(req);
  const { plan, until = null } = req.body || {};
  if (!id || !['free', 'pro', 'max'].includes(plan)) return bad(res);
  if (until !== null && !(Date.parse(until) > Date.now())) return bad(res, 'Aage ki date chuno.');
  await query('UPDATE users SET plan = $2, plan_expires_at = $3 WHERE id = $1',
    [id, plan, plan === 'free' || until === null ? null : new Date(until).toISOString()]);
  res.json({ ok: true });
});

adminRoutes.post('/admin/users/:id/status', ...write, async (req, res) => {
  const id = userId(req);
  const { status } = req.body || {};
  if (!id || !['active', 'blocked'].includes(status)) return bad(res);
  if (id === req.user.id) return bad(res, 'Aap khud ko block nahi kar sakte.');
  await query('UPDATE users SET status = $2 WHERE id = $1', [id, status]);
  if (status === 'blocked') await query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
  res.json({ ok: true });
});

adminRoutes.post('/admin/users/:id/reset-usage', ...write, async (req, res) => {
  const id = userId(req);
  if (!id) return bad(res);
  await query("DELETE FROM usage WHERE user_id = $1 AND day = (now() AT TIME ZONE 'Asia/Kolkata')::date", [id]);
  res.json({ ok: true });
});

const long = [requireSameOrigin, requireUser, requireAdmin, requireCsrf, json({ limit: '16kb' })];
const valid = (v) => typeof v === 'string' && v.length <= 2000 && !v.includes('\u0000');

adminRoutes.get('/admin/instructions', ...read, async (req, res) => {
  const row = (await query("SELECT value FROM app_settings WHERE key = 'instructions'")).rows[0];
  res.set('Cache-Control', 'no-store').json({ text: row?.value || '' });
});

adminRoutes.post('/admin/instructions', ...long, async (req, res) => {
  const { text } = req.body || {};
  if (!valid(text)) return bad(res, '2000 characters se kam rakho.');
  await query("INSERT INTO app_settings (key, value) VALUES ('instructions', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [text.trim()]);
  res.json({ ok: true });
});

adminRoutes.post('/admin/users/:id/instruction', ...long, async (req, res) => {
  const id = userId(req);
  const { text } = req.body || {};
  if (!id || !valid(text)) return bad(res, '2000 characters se kam rakho.');
  await query('UPDATE users SET custom_instruction = $2 WHERE id = $1', [id, text.trim()]);
  res.json({ ok: true });
});

adminRoutes.get('/admin/stats', ...read, async (req, res) => {
  const totals = (await query(`SELECT
    (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM users WHERE status = 'blocked') AS blocked,
    (SELECT count(*)::int FROM users WHERE plan <> 'free' AND (plan_expires_at IS NULL OR plan_expires_at > now())) AS paid,
    (SELECT count(*)::int FROM usage WHERE day = (now() AT TIME ZONE 'Asia/Kolkata')::date AND count > 0) AS active,
    (SELECT COALESCE(sum(count), 0)::int FROM usage WHERE day = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS messages,
    (SELECT count(*)::int FROM chats) AS chats`)).rows[0];
  const week = (await query(`SELECT to_char(d, 'DD Mon') AS day, COALESCE(sum(u.count), 0)::int AS count
    FROM generate_series((now() AT TIME ZONE 'Asia/Kolkata')::date - 6, (now() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day') d LEFT JOIN usage u ON u.day = d::date GROUP BY d ORDER BY d`)).rows;
  const s = Object.fromEntries((await query('SELECT key, value FROM app_settings')).rows.map((r) => [r.key, r.value]));
  res.set('Cache-Control', 'no-store').json({ totals, week, announcement: s.announcement || '', appLimit: Number(s.app_limit || 0) });
});

adminRoutes.post('/admin/config', ...long, async (req, res) => {
  const { announcement, appLimit } = req.body || {};
  if (!valid(announcement) || !Number.isInteger(appLimit) || appLimit < 0 || appLimit > 1000000) return bad(res);
  for (const [key, value] of [['announcement', announcement.trim()], ['app_limit', String(appLimit)]]) {
    await query('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]);
  }
  res.json({ ok: true });
});

adminRoutes.post('/admin/users/:id/delete-chats', ...write, async (req, res) => {
  const id = userId(req);
  if (!id) return bad(res);
  await query('DELETE FROM chats WHERE user_id = $1', [id]);
  res.json({ ok: true });
});
