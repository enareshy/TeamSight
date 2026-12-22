import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { ZodError } from 'zod';
import { HttpError } from './util.js';
import { requireAuth } from './auth.js';
import { accountRouter, authRouter } from './routes/account.js';
import { contactsRouter } from './routes/contacts.js';
import { conversationsRouter } from './routes/conversations.js';
import { salesRouter } from './routes/sales.js';
import { paymentsRouter } from './routes/payments.js';
import { marketingRouter } from './routes/marketing.js';
import { automationRouter } from './routes/automation.js';
import { sitesRouter } from './routes/sites.js';
import { growthRouter } from './routes/growth.js';
import { apiV1Router } from './routes/api-v1.js';
import { publicRouter } from './public/routes.js';
import { tick } from './runner.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback');
  app.use(['/api/contacts/import', '/api/media'], express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/p', publicRouter());
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/v1', apiV1Router());
  app.use('/api', authRouter());

  app.use('/api', requireAuth);
  app.use('/api', accountRouter());
  app.use('/api', contactsRouter());
  app.use('/api', conversationsRouter());
  app.use('/api', salesRouter());
  app.use('/api', paymentsRouter());
  app.use('/api', marketingRouter());
  app.use('/api', automationRouter());
  app.use('/api', sitesRouter());
  app.use('/api', growthRouter());
  // Runs the background jobs now (admins only); handy in development and for an outside scheduler.
  app.post('/api/runner/tick', async (req, res, next) => {
    try {
      if (req.session?.role !== 'admin') throw new HttpError(403, 'Admins only.');
      res.json(await tick());
    } catch (e) { next(e); }
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const fields: Record<string, string[]> = {};
      for (const i of err.issues) (fields[i.path.join('.') || '_'] ??= []).push(i.message);
      return res.status(400).json({ error: first ? `${first.path.length ? `${first.path.join('.')}: ` : ''}${first.message}` : 'Please check the form.', fields });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if ((err as { type?: string }).type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
    if ((err as { code?: string }).code === '23505') return res.status(409).json({ error: 'That already exists.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });
  return app;
}
