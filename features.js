import { Router, json } from 'express';
import { query } from './db.js';
import { requireUser, requireAdmin, requireSameOrigin, requireCsrf } from './auth.js';

export const featureRoutes = Router();
const admin = [requireUser, requireAdmin];
const write = [requireSameOrigin, requireUser, requireCsrf, json({ limit: '32kb' })];
const bad = (res) => res.status(400).json({ error: { code: 'bad_request', message: 'Invalid value.' } });
const str = (v, max) => typeof v === 'string' && v.length <= max && !v.includes('\u0000');

export const modelConfig = async (tier) => (await query('SELECT * FROM model_config WHERE tier = $1', [tier])).rows[0] || { enabled: true };
export const fallbackOn = async () => (await query("SELECT value FROM app_settings WHERE key = 'auto_fallback'")).rows[0]?.value === '1';

export async function loadModel(req, res, next) {
  req.cfg = (await query('SELECT * FROM model_config WHERE tier = $1', [req.chat.tier])).rows[0] || { enabled: true };
  if (!req.cfg.enabled) return res.status(503).json({ error: { code: 'disabled', message: 'This mode is turned off right now. Choose another.' } });
  next();
}

export const logError = (info, err, userId, chat, model) =>
  query(`INSERT INTO error_logs (status, code, mode, model, message, user_id) VALUES ($1,$2,$3,$4,$5,$6)`,
    [Number(err?.status) || info.status, info.code, `${chat.tier}/${chat.mode}`, model || 'default', String(err?.message || info.message).replaceAll('\u0000', '').slice(0, 1000), userId])
    .then(() => query('DELETE FROM error_logs WHERE id <= (SELECT max(id) - 500 FROM error_logs)'))
    .catch((e) => console.error('Error log failed:', e.message));

featureRoutes.get('/admin/models', ...admin, async (req, res) =>
  res.json({ models: (await query('SELECT * FROM model_config ORDER BY tier')).rows, fallback: await fallbackOn() }));
featureRoutes.post('/admin/fallback', ...write, requireAdmin, async (req, res) => {
  await query("INSERT INTO app_settings (key, value) VALUES ('auto_fallback', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [req.body?.on === true ? '1' : '0']);
  res.json({ ok: true });
});
featureRoutes.get('/admin/errors', ...admin, async (req, res) =>
  res.json({ errors: (await query('SELECT * FROM error_logs ORDER BY id DESC LIMIT 100')).rows }));
featureRoutes.post('/admin/models/:tier', ...write, requireAdmin, async (req, res) => {
  const { model, thinking, prompt, enabled, temperature = null, max_tokens = null } = req.body || {};
  if (temperature !== null && !(typeof temperature === 'number' && temperature >= 0 && temperature <= 2)) return bad(res);
  if (max_tokens !== null && !(Number.isInteger(max_tokens) && max_tokens >= 256 && max_tokens <= 65536)) return bad(res);
  if (!str(model, 100) || !/^[\w./-]*$/.test(model) || !['', 'low', 'medium', 'high'].includes(thinking) || !str(prompt, 8000) || typeof enabled !== 'boolean') return bad(res);
  await query('UPDATE model_config SET model=$2, thinking=$3, prompt=$4, enabled=$5, temperature=$6, max_tokens=$7 WHERE tier=$1', [req.params.tier, model, thinking, prompt.trim(), enabled, temperature, max_tokens]);
  res.json({ ok: true });
});
featureRoutes.post('/admin/users/:id/limit', ...write, requireAdmin, async (req, res) => {
  const id = Number(req.params.id), { limit } = req.body || {};
  if (!Number.isInteger(id) || (limit !== null && !(Number.isInteger(limit) && limit > 0 && limit <= 100000))) return bad(res);
  await query('UPDATE users SET daily_limit=$2 WHERE id=$1', [id, limit]);
  res.json({ ok: true });
});
featureRoutes.get('/me/instruction', requireUser, (req, res) => res.json({ text: req.user.own_instruction }));
featureRoutes.post('/me/instruction', ...write, async (req, res) => {
  if (!str(req.body?.text, 2000)) return bad(res);
  await query('UPDATE users SET own_instruction=$2 WHERE id=$1', [req.user.id, req.body.text.trim()]);
  res.json({ ok: true });
});

featureRoutes.delete('/chats/:id', requireSameOrigin, requireUser, requireCsrf, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return bad(res);
  await query('DELETE FROM chats WHERE user_id=$1 AND id=$2', [req.user.id, id]);
  res.json({ ok: true });
});
featureRoutes.post('/feedback', ...write, async (req, res) => {
  const { rating, question, answer } = req.body || {};
  if (![1, -1].includes(rating) || !str(question, 2000) || !str(answer, 4000)) return bad(res);
  await query('INSERT INTO feedback (user_id, rating, question, answer) VALUES ($1,$2,$3,$4)', [req.user.id, rating, question, answer]);
  res.json({ ok: true });
});
featureRoutes.get('/admin/feedback', ...admin, async (req, res) =>
  res.json({ items: (await query('SELECT * FROM feedback WHERE rating = -1 ORDER BY id DESC LIMIT 100')).rows }));
