import express, { Application } from 'express';
import path from 'node:path';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import { RedisStore } from 'rate-limit-redis';
import { env, corsOrigins } from './config/env';
import { getRedis } from './config/redis';
import { requestId } from './middleware/request-id';
import { requestLogger } from './middleware/request-logger';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import healthRoutes from './routes/health.routes';
import apiV1 from './routes/index';
import authRoutes from './routes/auth.routes';
import meRoutes from './routes/me.routes';
import verificationRoutes from './routes/verification.routes';
import adminRoutes from './routes/admin.routes';
import publicRoutes from './routes/public.routes';
import walletRoutes from './routes/wallet.routes';
import orderRoutes from './routes/order.routes';
import paymentsRoutes from './routes/payments.routes';
import disputeRoutes from './routes/dispute.routes';
import notificationRoutes from './routes/notification.routes';
import sellerRoutes from './routes/seller.routes';
import engageRoutes from './routes/engage.routes';
import { csrfProtection } from './middleware/csrf';

export function createApp(): Application {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Public product images — served before helmet so they carry a cross-origin resource policy.
  app.use('/media', express.static(path.join(path.resolve(env.STORAGE_DIR), 'public'), {
    setHeaders: (res) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=86400');
    },
  }));

  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { (req as unknown as { rawBody?: string }).rawBody = buf.toString('utf8'); } }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(requestId);
  app.use(requestLogger);

  // Global rate limit backed by Redis (per-route classes are added per module).
  const limiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
    skip: () => env.NODE_ENV === 'test',
    standardHeaders: true,
    legacyHeaders: false,
    store: new RedisStore({
      sendCommand: (...args: string[]): Promise<never> =>
        getRedis().call(args[0] as string, ...args.slice(1)) as Promise<never>,
    }),
  });
  app.use(limiter);

  // Liveness/readiness are unversioned.
  app.use('/', healthRoutes);
  app.use('/api/v1', csrfProtection);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/me', meRoutes);
  app.use('/api/v1/verification', verificationRoutes);
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/v1/seller', sellerRoutes);
  app.use('/api/v1/wallet', walletRoutes);
  app.use('/api/v1/orders', orderRoutes);
  app.use('/api/v1/payments', paymentsRoutes);
  app.use('/api/v1/disputes', disputeRoutes);
  app.use('/api/v1/notifications', notificationRoutes);
  app.use('/api/v1', engageRoutes);
  app.use('/api/v1', publicRoutes);
  app.use('/api/v1', apiV1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
