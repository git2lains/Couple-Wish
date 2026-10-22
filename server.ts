import 'dotenv/config';
import express from 'express';
import path from 'path';
import cors from 'cors';
import { createServer as createViteServer } from 'vite';
import { registerPostgresBackend } from './src/server/db-postgres';
import { initDb } from './src/server/db';
import { getFromR2 } from './src/server/r2';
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

app.use(cors());
app.use(express.json());

// Serve uploads from Cloudflare R2
app.get('/uploads/*', async (req, res) => {
  try {
    const key = req.path.replace(/^\/uploads\//, '');
    const obj = await getFromR2(process.env, key);
    if (!obj) {
      return res.sendStatus(404);
    }
    res.setHeader('Content-Type', obj.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000');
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

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
