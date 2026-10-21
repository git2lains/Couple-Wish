import express from 'express';
import path from 'path';
import cors from 'cors';
import { createServer as createViteServer } from 'vite';
import { initDb } from './src/server/db';
import authRoutes from './src/server/routes/auth';
import wishesRoutes from './src/server/routes/wishes';
import userRoutes from './src/server/routes/users';
import statisticsRoutes from './src/server/routes/statistics';
import uploadRoutes from './src/server/routes/upload';
import secretsRoutes from './src/server/routes/secrets';

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

// Serve uploads
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// Init DB
initDb().catch(console.error);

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
