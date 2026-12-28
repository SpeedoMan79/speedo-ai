import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { corsGuard, rateLimit, validateChat } from './security.js';
import { streamReply, describeError, configProblems } from './ai.js';
import { authRoutes, requireUser, requireSameOrigin, requireCsrf } from './auth.js';
import { migrate } from './db.js';
import { useQuota, refund, checkModel } from './quota.js';
import { chatRoutes } from './chats.js';
import { adminRoutes } from './admin.js';
import { instructionsFor } from './instructions.js';

// Stop at startup if a required setting is missing
const problems = configProblems();
for (const name of ['DATABASE_URL', 'GOOGLE_CLIENT_ID', 'ADMIN_EMAILS']) {
  if (!process.env[name]) problems.push(`Missing environment variable: ${name}`);
}
if (problems.length) {
  problems.forEach((p) => console.error(p));
  process.exit(1);
}

import { featureRoutes, loadModel, logError, modelConfig, fallbackOn } from './features.js';

const PORT = process.env.PORT || 3000;
const TIMEOUT_MS = 120_000;
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // Render runs one proxy in front of the app

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  next();
});

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use('/api', corsGuard);
app.use('/api', authRoutes);
app.use('/api', chatRoutes);
app.use('/api', adminRoutes);
app.use('/api', featureRoutes);

// Order matters: limit attempts, check the login, read the body, then count usage
app.post(
  '/api/chat',
  rateLimit,
  requireSameOrigin,
  requireUser,
  requireCsrf,
  express.json({ limit: '8mb' }),
  validateChat,
  checkModel,
  loadModel,
  useQuota,
  async (req, res) => {
    const { mode, tier, messages } = req.chat;
    const stop = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stop.abort(); }, TIMEOUT_MS);
    // Fires if the user presses Stop or closes the page
    res.on('close', () => stop.abort());

    const send = (event) => {
      if (!res.headersSent) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        });
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    let gotText = false;
    try {
      const extra = await instructionsFor(req.user);
      const run = async (tier, cfg, note = '') => {
        for await (const text of streamReply({ cfg, extra, mode, tier, messages, files: req.chat.files, signal: stop.signal })) {
          if (stop.signal.aborted) break;
          send({ type: 'delta', text: gotText ? text : note + text });
          gotText = true;
        }
      };
      try {
        await run(tier, req.cfg);
      } catch (err) {
        const info = describeError(err);
        if (gotText || tier === 'fast' || stop.signal.aborted || !['quota', 'busy'].includes(info.code) || !(await fallbackOn())) throw err;
        const fast = await modelConfig('fast');
        if (!fast.enabled) throw err;
        await logError(info, err, req.user.id, req.chat, req.cfg.model);
        await run('fast', fast, `_${tier.toUpperCase()} abhi busy hai, ye jawab Fast se hai._\n\n`);
      }
      if (stop.signal.aborted) throw new Error('Request aborted');
      if (!gotText) throw new Error('Empty reply');
      send({ type: 'done' });
      res.end();
    } catch (err) {
      if (!gotText && !res.destroyed) await refund(req.user.id);
      if (res.destroyed) return; // the user has already left
      const info = timedOut
        ? { status: 504, code: 'timeout', message: 'The reply took too long. Please try again.' }
        : describeError(err);
      await logError(info, err, req.user.id, req.chat, req.cfg.model);
      console.error('Chat error:', info.code, err?.status ?? '', err?.message);
      const detail = { code: info.code, message: info.message, status: info.status, mode: tier,
        ...(req.user.role === 'admin' && { provider: String(err?.message || '').slice(0, 300) }) };
      if (res.headersSent) {
        send({ type: 'error', ...detail });
        res.end();
      } else {
        res.status(info.status).json({ error: detail });
      }
    } finally {
      clearTimeout(timer);
    }
  },
);

app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Unknown API route.' } });
});

app.use(express.static(publicDir));
app.get(/^\/admin(\/.*)?$/, (req, res) => res.sendFile(path.join(publicDir, 'admin.html')));
app.get(/^\/(c\/\d+|settings)$/, (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

// Bad JSON, oversized requests and unexpected errors
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  const message = status === 413 ? 'This conversation is too large. Start a new chat.'
    : status < 500 ? 'The request could not be read.'
    : 'Something went wrong on the server.';
  if (status === 500) console.error(err);
  res.status(status).json({ error: { code: status === 500 ? 'server_error' : 'bad_request', message } });
});

await migrate();

app.listen(PORT, '0.0.0.0', (error) => {
  if (error) throw error;
  console.log(`Speedo AI listening on port ${PORT}`);
});
