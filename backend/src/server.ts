import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import routes from './routes';
import authRoutes from './routes/authRoutes';
import * as config from './config';
import { logger } from './utils/logger';
import { jobQueue } from './services/jobQueue';
import { markExpiredJobs, checkJobActivity, deleteOldInactiveJobs } from './services/jobManagerService';
import { scoreJobs } from './services/scoreService';
import { closeBrowser } from './services/browserManager';
import { prisma } from './lib/prisma';
import { errorHandler } from './middleware/errorHandler';

// Fail fast if required configuration/secrets are missing.
config.validateConfig();

const app = express();
const port = Number(process.env.PORT || 8000);

const allowedOrigins = config.getAllowedOrigins();

// Helmet defaults can interfere with cross-origin API access from a separate frontend host.
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

app.use(cors({
  origin: (origin, callback) => {
    if (config.isOriginAllowed(origin, allowedOrigins)) {
      callback(null, true);
    } else {
      logger.warn({ origin, allowedOrigins }, 'Blocked CORS origin');
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

logger.info({ allowedOrigins, nodeEnv: process.env.NODE_ENV }, 'CORS configured');
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Basic global rate limiting to protect the API from abuse.
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_MAX || 300),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: req => req.method === 'OPTIONS',
}));

// Stricter limiter for auth endpoints (brute-force protection).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: req => req.method === 'OPTIONS',
});

// Serve static uploads
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Routes
app.use('/auth', authLimiter, authRoutes);
app.use('/', routes);

// Centralized error handler (must be registered last).
app.use(errorHandler);

const server = app.listen(port, () => {
  logger.info({ port, env: process.env.NODE_ENV || 'development' }, '🚀 Server is running');
});

// --- Scheduled background tasks (enqueued so they share the worker) ---

// Job management every 24 hours.
const maintenanceTimer = setInterval(() => {
  jobQueue.enqueue('job-maintenance', async () => {
    await markExpiredJobs();
    await checkJobActivity();
    await deleteOldInactiveJobs();
  });
}, 24 * 60 * 60 * 1000);

// Job scoring every hour (all users).
const scoringTimer = setInterval(() => {
  jobQueue.enqueue('scheduled-scoring', async () => {
    await scoreJobs();
  });
}, 60 * 60 * 1000);

// --- Graceful shutdown ---
async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  clearInterval(maintenanceTimer);
  clearInterval(scoringTimer);
  server.close();
  try {
    await closeBrowser();
    await prisma.$disconnect();
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
