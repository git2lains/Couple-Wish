import 'dotenv/config';
import express from 'express';
import path from 'path';
import cors from 'cors';
import { createServer as createViteServer } from 'vite';
import { registerPostgresBackend } from './src/server/db-postgres';
import { initDb } from './src/server/db';
import { getFromR2 } from './src/server/r2';
import { isOriginAllowed } from './src/server/security/cors';
import { isTrustProxyEnabled } from './src/server/security/rate-limit';
import {
  isInlineSafeContentType,
  safeContentTypeFor,
} from './src/server/security/upload-policy';
import authRoutes from './src/server/routes/auth';
import wishesRoutes from './src/server/routes/wishes';
import userRoutes from './src/server/routes/users';
import statisticsRoutes from './src/server/routes/statistics';
import uploadRoutes from './src/server/routes/upload';
import secretsRoutes from './src/server/routes/secrets';

// Cloudflare Workers cannot open raw TCP sockets, so the `pg` driver is only
// registered here in the Node.js entrypoint. Inside Workers the Supabase HTTP
// API is used instead.
registerPostgresBackend();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Express' `trust proxy` setting decides whether `req.ip` is taken from the
// socket address or from the `X-Forwarded-For` header. Enabling it blindly
// would let a client spoof `X-Forwarded-For` (and therefore rotate its
// rate-limit bucket), so it is only enabled when the deployment really runs
// behind a reverse proxy that overwrites the header.
if (isTrustProxyEnabled()) {
  app.set('trust proxy', true);
}

const CONTENT_SECURITY_POLICY =
  "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox";

/**
 * CORS is restricted to an explicit allowlist. The API uses the
 * `Authorization: Bearer` scheme, so answering with `Access-Control-Allow-Origin: *`
 * would let any website on the internet read the API responses.
 */
app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin || null, process.env)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  })
);
app.options('*', (req, res) => {
  res.sendStatus(isOriginAllowed(req.header('Origin'), process.env) ? 204 : 403);
});

app.use(express.json());

// Serve uploads from Cloudflare R2
app.get('/uploads/*', async (req, res) => {
  try {
    const key = req.path.replace(/^\/uploads\//, '');
    const obj = await getFromR2(process.env, key);
    if (!obj) {
      return res.sendStatus(404);
    }

    // Never trust the stored content type blindly: only allowlisted media
    // types are served as-is, everything else is served as a binary download.
    const contentType = safeContentTypeFor(obj.contentType);
    const fileName =
      String(key)
        .split('?')[0]
        .split('/')
        .pop()
        ?.replace(/[^A-Za-z0-9._-]/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 100) || 'download';

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    res.setHeader('Content-Disposition', `${isInlineSafeContentType(contentType) ? 'inline' : 'attachment'}; filename="${fileName}"`);
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(Buffer.from(obj.data));
  } catch (err) {
    res.sendStatus(500);
  }
});

// Init DB
initDb(process.env).catch(console.error);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/wishes', wishesRoutes);
app.use('/api/users', userRoutes);
app.use('/api/statistics', statisticsRoutes);
app.use('/api/secrets', secretsRoutes);
app.use('/api/upload', uploadRoutes);

/**
 * `true` when this file runs as the bundled production server
 * (`dist/server.cjs`, built by `npm run build:server`).
 *
 * The bundle is CommonJS, so Node provides `__filename`; the ESM source that
 * `npm run dev` executes through `tsx` does not have it. This lets the
 * production bundle serve `dist/` without relying on `NODE_ENV` being set by
 * the caller (which `npm start` does not do, and which would break the
 * Windows shell anyway).
 */
const IS_BUNDLED = typeof __filename !== 'undefined' && __filename.endsWith('.cjs');

async function startServer() {
  if (process.env.NODE_ENV !== 'production' && !IS_BUNDLED) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Terminal error handler. It is registered LAST so that it also catches
  // the errors of the static/Vite middleware above. Without it Express uses
  // its default handler, which renders the error message AND the stack trace
  // (absolute server paths) to the client.
  app.use(
    (
      err: any,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      console.error('[server] unhandled error:', err);
      if (res.headersSent) return next(err);
      const status = Number(err?.status || err?.statusCode || 500);
      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: 'Internal server error' });
    }
  );

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
