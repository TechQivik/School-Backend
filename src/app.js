import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import authRoutes from './routes/auth.routes.js';
import schoolRoutes from './routes/school.routes.js';
import planRoutes from './routes/plan.routes.js';
import moduleRoutes from './routes/module.routes.js';
import subscriptionRoutes from './routes/subscription.routes.js';
import branchRoutes from './routes/branch.routes.js';
import adminRoutes from './routes/admin.routes.js';
import { deliverDueNotifications, pushAfterChanges } from './utils/push.js';
import { checkBusTrips } from './modules/transport.jobs.js';
import publicRoutes from './routes/public.routes.js';
import { createUpcomingPeriodReminders } from './utils/timetableNotifications.js';
import { createUpcomingExtraSessionReminders } from './utils/extraSessionNotifications.js';
import { runDueFinanceRecurring } from './controllers/platform-finance.controller.js';
import schoolModuleRoutes from './routes/school-modules.routes.js';
import { billingRouter, payRouter } from './routes/payments.routes.js';
import logisticsDeviceRouter from './modules/logistics.device.js';
import { checkLogisticsDue } from './modules/logistics.analytics.js';
import { notFound, errorHandler } from './middleware/error.middleware.js';
import connectDB from './config/db.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.set('trust proxy', true);
app.use(cors({
  // CLIENT_ORIGIN may hold several origins separated by commas
  // (e.g. the web app plus the Ionic app: capacitor://localhost,http://localhost).
  origin: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map((o) => o.trim()),
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Client'],
  exposedHeaders: ['Content-Disposition'],
}));
// 1 MB for normal requests; chapters can carry a scanned PDF for the AI to read (up to ~8 MB).
const rawWebhook = express.raw({ type: '*/*', limit: '1mb' });   // Razorpay webhooks: the signature covers the exact bytes
const jsonSmall = express.json({ limit: '1mb' }), jsonLarge = express.json({ limit: '12mb' }), jsonCertificates = express.json({ limit: '6mb' });
app.use((req, res, next) => {
  if (req.path.startsWith('/api/v1/pay/webhook/')) return rawWebhook(req, res, next);
  if (req.path.endsWith('/school/question-bank/chapters')) return jsonLarge(req, res, next);
  if (/\/school\/teachers\/(?:with-certificates|[^/]+\/certificates)$/.test(req.path)) return jsonCertificates(req, res, next);
  if (/\/school\/(?:events|portfolio)(?:\/|$)/.test(req.path)) return jsonLarge(req, res, next);
  if (req.path.endsWith('/school/website/media') || /\/school\/website\/pages\/[^/]+$/.test(req.path)) return jsonCertificates(req, res, next); // website media upload (≤ 4 MB file) / large pages
  if (/\/school\/chat\/threads\/[^/]+\/messages$/.test(req.path)) return jsonCertificates(req, res, next); // photo / PDF in chat
  return jsonSmall(req, res, next);
});
app.use(cookieParser());
// Cloudflare Workers forbid timers at startup, so the limiter (which starts a
// cleanup timer) is created on the first request instead of at module load.
let authLimiter;
app.use('/api/v1/auth', (req, res, next) => {
  authLimiter ??= rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // On Cloudflare the client IP arrives in CF-Connecting-IP.
    keyGenerator: (r) => (globalThis.__nodeServer ? r.ip : r.headers['cf-connecting-ip'] || r.ip) || 'unknown',
    validate: false,
    // Only count login attempts (POST). Page loads call GET /auth/me and must not use up the quota.
    skip: (r) => r.method !== 'POST',
  });
  return authLimiter(req, res, next);
});
app.get('/api/v1/health', (_req, res) => res.json({ success: true, message: 'SchoolFlow API is healthy', build: 'subscriptions-v2', features: ['subscription-cancel', 'subscription-reactivate', 'dashboards', 'school-login-gate'] }));
// Make sure MongoDB is connected before any route that needs it.
app.use(async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (err) { next(err); }
});
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/schools', schoolRoutes);
app.use('/api/v1/plans', planRoutes);
app.use('/api/v1/modules', moduleRoutes);
app.use('/api/v1/subscriptions', subscriptionRoutes);
app.use('/api/v1/branches', branchRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/billing', billingRouter);   // School Admin pays for the plan (Razorpay)
app.use('/api/v1/pay', payRouter);            // Razorpay return page + webhooks
app.use('/api/v1/public', publicRoutes);   // online admission form + privacy notice (no login)
app.use('/api/v1/school', pushAfterChanges, schoolModuleRoutes);
app.use('/api/v1/logistics-device', pushAfterChanges, logisticsDeviceRouter);   // GPS trackers / RFID readers (device key, Logistics → Settings)   // pushAfterChanges: sends new notices to phones (utils/push.js)
/** Every minute: class / session reminders and notices whose From date has come. */
export async function runDueJobs() {
  const reminders = await createUpcomingPeriodReminders();
  const extraSessionReminders = await createUpcomingExtraSessionReminders();
  const bus = await checkBusTrips().catch((e) => ({ error: e.message }));   // bus trip start-time reminders + auto-end
  const logistics = await checkLogisticsDue().catch((e) => ({ error: e.message }));   // document expiry + service due (hourly)
  const delivery = await deliverDueNotifications();
  return { reminders, extraSessionReminders, bus, logistics, delivery };
}
// Called only by the Cloudflare cron. A Node server runs these jobs itself.
app.post('/api/v1/internal/push-due', async (req, res) => {
  if (globalThis.__nodeServer || req.headers['x-internal-cron'] !== '1') return res.status(404).json({ success: false, message: 'Not found.' });
  try {
    res.json({ success: true, data: await runDueJobs() });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});
app.post('/api/v1/internal/finance-recurring-due', async (req, res, next) => {
  if (globalThis.__nodeServer || req.headers['x-internal-cron'] !== '1') return res.status(404).json({ success: false, message: 'Not found.' });
  try { await runDueFinanceRecurring(req, res, next); } catch (error) { next(error); }
});
app.use(notFound);
app.use(errorHandler);

export default app;
