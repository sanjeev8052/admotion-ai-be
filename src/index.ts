import 'dotenv/config';
import cors from 'cors';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { closeDatabase, connectDatabase, isUsingPostgres } from './config/db.js';
import { LOGOS_DIR } from './controllers/companyController.js';
import authRoutes from './routes/authRoutes.js';
import companyRoutes from './routes/companyRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import videoRoutes from './routes/videoRoutes.js';
import { isGeminiConfigured } from './services/geminiService.js';
import { FALLBACK_IMAGES_DIR, isPixabayConfigured } from './services/pixabayService.js';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getAllowedOrigins(): string[] {
  const configured = process.env.CLIENT_ORIGIN?.trim();
  if (!configured) {
    if (isProduction) {
      console.warn('[CORS] CLIENT_ORIGIN is not set in production. Set it to your deployed frontend URL.');
      return [];
    }
    return ['http://localhost:5173', 'http://127.0.0.1:5173'];
  }
  return configured
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

async function bootstrap(): Promise<void> {
  await connectDatabase();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const allowedOrigins = getAllowedOrigins();
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow same-origin/non-browser tools (curl, server-to-server) and configured frontend origins
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  if (!fs.existsSync(LOGOS_DIR)) {
    fs.mkdirSync(LOGOS_DIR, { recursive: true });
  }
  app.use(
    '/uploads/logos',
    express.static(LOGOS_DIR, {
      dotfiles: 'ignore',
      index: false,
      maxAge: '7d',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  if (fs.existsSync(FALLBACK_IMAGES_DIR)) {
    app.use(
      '/assets/images',
      express.static(FALLBACK_IMAGES_DIR, {
        dotfiles: 'ignore',
        index: false,
        maxAge: '7d',
      })
    );
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      database: isUsingPostgres() ? 'postgresql' : 'local_json',
      pixabayEnabled: isPixabayConfigured(),
      aiEnabled: isGeminiConfigured(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/companies', companyRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/videos', videoRoutes);

  app.use(
    '/api',
    (
      err: Error & { code?: string; status?: number },
      _req: Request,
      res: Response,
      _next: NextFunction
    ) => {
      if (err?.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Logo file is too large. Maximum size is 3 MB.' });
        return;
      }
      const status = typeof err?.status === 'number' ? err.status : 500;
      console.error('[API Error]', err?.message || err);
      res
        .status(status)
        .json({ error: status < 500 ? err.message : 'An unexpected server error occurred.' });
    }
  );

  // Optional: serve built frontend when FRONTEND_DIST_DIR is configured
  if (isProduction) {
    const feDistEnv = process.env.FRONTEND_DIST_DIR?.trim();
    const feDist = feDistEnv ? path.resolve(feDistEnv) : '';
    if (feDist && fs.existsSync(feDist)) {
      app.use(express.static(feDist));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(feDist, 'index.html'));
      });
    }
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[AdMotion AI Server] Listening on http://localhost:${PORT} (db=${isUsingPostgres() ? 'postgresql' : 'local_json'}, pixabay=${isPixabayConfigured() ? 'enabled' : 'disabled'}, ai=${isGeminiConfigured() ? 'enabled' : 'disabled'})`
    );
  });

  const shutdown = async () => {
    console.log('[AdMotion AI Server] Shutting down...');
    httpServer.close();
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  console.error('[AdMotion AI Server] Failed to start:', err);
  process.exit(1);
});
