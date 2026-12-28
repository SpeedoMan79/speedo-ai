import { Router, json } from 'express';
import { query } from './db.js';
import { requireUser, requireSameOrigin, requireCsrf } from './auth.js';

const KEEP = 200; // newest chats kept per user
export const chatRoutes = Router();
const write = [requireSameOrigin, requireUser, requireCsrf];
const bad = (res) => res.status(400).json({ error: { code: 'bad_chat', message: 'The chat could not be saved.' } });
const text = (v) => v.replaceAll('\u0000', '');

chatRoutes.get('/chats', requireUser, async (req, res) => {
  const { rows } = await query('SELECT id, mode, title, msgs FROM chats WHERE user_id = $1 ORDER BY updated_at DESC', [req.user.id]);
  res.set('Cache-Control', 'no-store').json({ chats: rows.map((c) => ({ ...c, id: Number(c.id) })) });
});

chatRoutes.put('/chats/:id', ...write, json({ limit: '2mb' }), async (req, res) => {
  const id = Number(req.params.id);
  const { mode, title, msgs } = req.body || {};
  const valid = Number.isSafeInteger(id) && id > 0 && (mode === 'chat' || mode === 'code')
    && typeof title === 'string' && Array.isArray(msgs) && msgs.length <= 1000
    && msgs.every((m) => Array.isArray(m) && (m[0] === 'user' || m[0] === 'ai') && m.length <= 3 && m.every((v) => typeof v === 'string'));
  if (!valid) return bad(res);
  await query(
    `INSERT INTO chats (user_id, id, mode, title, msgs) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, id) DO UPDATE SET title = $4, msgs = $5, updated_at = now()`,
    [req.user.id, id, mode, text(title).slice(0, 100), JSON.stringify(msgs.map((m) => m.map(text)))]);
  await query(`DELETE FROM chats WHERE user_id = $1 AND id IN
                 (SELECT id FROM chats WHERE user_id = $1 ORDER BY updated_at DESC OFFSET ${KEEP})`, [req.user.id]);
  res.json({ ok: true });
});

chatRoutes.delete('/chats', ...write, async (req, res) => {
  await query('DELETE FROM chats WHERE user_id = $1', [req.user.id]);
  res.json({ ok: true });
});
