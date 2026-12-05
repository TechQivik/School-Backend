import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import authRoutes from './routes/auth.routes.js';
import schoolRoutes from './routes/school.routes.js';
import planRoutes from './routes/plan.routes.js';
import subscriptionRoutes from './routes/subscription.routes.js';
import branchRoutes from './routes/branch.routes.js';
import schoolModuleRoutes from './routes/school-modules.routes.js';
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
}));
app.use(express.json({ limit: '1mb' }));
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
    keyGenerator: (r) => r.headers['cf-connecting-ip'] || r.ip || 'unknown',
    validate: false,
  });
  return authLimiter(req, res, next);
});
app.get('/api/v1/health', (_req, res) => res.json({ success: true, message: 'SchoolFlow API is healthy' }));
// Make sure MongoDB is connected before any route that needs it.
app.use(async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (err) { next(err); }
});
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/schools', schoolRoutes);
app.use('/api/v1/plans', planRoutes);
app.use('/api/v1/subscriptions', subscriptionRoutes);
app.use('/api/v1/branches', branchRoutes);
app.use('/api/v1/school', schoolModuleRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
