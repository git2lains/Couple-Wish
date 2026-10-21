import express from 'express';
import path from 'path';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

import { initDb } from './src/server/db';
import authRoutes from './src/server/routes/auth';
import wishesRoutes from './src/server/routes/wishes';
import userRoutes from './src/server/routes/users';
import statisticsRoutes from './src/server/routes/statistics';
import uploadRoutes from './src/server/routes/upload';
import secretsRoutes from './src/server/routes/secrets';
import os from 'os';
import { exec } from 'child_process';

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

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  let fallbackIp = 'localhost';
  for (const name of Object.keys(interfaces)) {
    const isVirtual = name.toLowerCase().includes('vmware') || name.toLowerCase().includes('virtual') || name.toLowerCase().includes('wsl') || name.toLowerCase().includes('vbox');
    for (const iface of interfaces[name]!) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (!isVirtual && !iface.address.startsWith('169.254')) {
          return iface.address;
        }
        if (fallbackIp === 'localhost' || fallbackIp.startsWith('169.254')) {
          fallbackIp = iface.address;
        }
      }
    }
  }
  return fallbackIp !== 'localhost' ? fallbackIp : 'localhost';
}

async function startServer() {
  if (typeof __dirname !== 'undefined' && __dirname.includes('snapshot')) {
    process.env.NODE_ENV = 'production';
  }

  if (process.env.NODE_ENV !== 'production') {
    const viteModule = await import('vite');
    const vite = await viteModule.createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = typeof __dirname !== 'undefined' ? __dirname : path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const ip = getLocalIp();
    const url = `http://${ip}:${PORT}`;
    const localUrl = `http://localhost:${PORT}`;

    console.log(`\n======================================================`);
    console.log(`Couple Wish`);
    console.log(`version 1.2 by github/lainso`);
    console.log(`======================================================`);
    console.log(`System is running now!`);
    console.log(`You can visit it by:`);
    console.log(`   - Local:    ${localUrl}`);
    console.log(`   - Network:  ${url}`);
    console.log(`======================================================`);
    console.log(`Trying to open the browser automatically, please keep this window open...`);
    console.log(`\nTips: Your phone and the computer running the program must be connected to the same Wi-Fi network to access the system.`);
    
    console.log(`\n\n======================================================`);
    console.log(`情侣愿望`);
    console.log(`由 github/lainso 开发，版本号：1.2`);
    console.log(`======================================================`);
    console.log(`系统已成功运行！`);
    console.log(`打开浏览器并输入以下网址即可访问系统:`);
    console.log(`   - 本地访问:    ${localUrl}`);
    console.log(`   - 局域网访问:  ${url}`);
    console.log(`======================================================`);
    console.log(`尝试自动打开浏览器，请保持此窗口打开...`);
    console.log(`\n提示：手机和运行程序的电脑要连接同一个 Wifi 才能访问系统\n`);
    
    let command = '';
    const platform = process.platform;
    if (platform === 'win32') {
      command = `start "" "${localUrl}"`;
    } else if (platform === 'darwin') {
      command = `open "${localUrl}"`;
    } else {
      command = `xdg-open "${localUrl}"`;
    }

    exec(command, (err: any) => {
      if (err) {
        console.log(`Failed to auto-open browser, please click the link above.`);
      }
    });
  });
}

startServer();
