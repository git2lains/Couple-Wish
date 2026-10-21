import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import pool from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'supersecret_jwt_key_here';

router.get('/config', (req, res) => {
  res.json({
    turnstileSiteKey: process.env.VITE_TURNSTILE_SITE_KEY || ''
  });
});

async function verifyTurnstileToken(token?: string) {
  const secretKey = process.env.TURNSTILE_SECRET_KEY;
  if (!secretKey) return true; // Disabled
  if (!token) return false;

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `secret=${encodeURIComponent(secretKey)}&response=${encodeURIComponent(token)}`,
    });

    const data = await response.json();
    return data.success;
  } catch (err) {
    return false;
  }
}

router.post('/register', async (req, res) => {
  const { email, password, nickname, turnstileToken } = req.body;
  try {
    const isTokenValid = await verifyTurnstileToken(turnstileToken);
    if (!isTokenValid) {
      return res.status(400).json({ error: 'captcha_failed' });
    }

    const [existing]: any = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (existing.length > 0) return res.status(400).json({ error: 'Email already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const id = crypto.randomUUID();

    await pool.query(
      'INSERT INTO users (id, email, password, nickname) VALUES (?, ?, ?, ?)',
      [id, email, hashedPassword, nickname || 'User']
    );

    const token = jwt.sign({ uid: id, email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { uid: id, email, nickname } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/login', async (req, res) => {
  const { email, password, turnstileToken } = req.body;
  try {
    const isTokenValid = await verifyTurnstileToken(turnstileToken);
    if (!isTokenValid) {
      return res.status(400).json({ error: 'captcha_failed' });
    }

    const [users]: any = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (users.length === 0) return res.status(400).json({ error: 'Invalid credentials' });

    const user = users[0];
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) return res.status(400).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ uid: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { uid: user.id, email: user.email, nickname: user.nickname, partnerId: user.partnerId } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/me', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user.uid;
    const [users]: any = await pool.query('SELECT id as uid, email, nickname, partnerId, createdAt FROM users WHERE id = ?', [userId]);
    if (users.length === 0) return res.sendStatus(404);
    res.json(users[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/password', authenticateToken, async (req: AuthRequest, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) return res.status(400).json({ error: 'Missing fields' });
  try {
    const [users]: any = await pool.query('SELECT password FROM users WHERE id = ?', [req.user.uid]);
    if (users.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const validPassword = await bcrypt.compare(oldPassword, users[0].password);
    if (!validPassword) return res.status(401).json({ error: 'Invalid old password' });
    
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const [result]: any = await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, req.user.uid]);
    if (result.affectedRows === 0) {
      return res.status(400).json({ error: 'Failed to update password in database' });
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

function generateRecoveryKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let key = '';
  for (let i = 0; i < 25; i++) {
    if (i > 0 && i % 5 === 0) key += '-';
    key += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return key;
}

router.post('/forgot-password/request', async (req, res) => {
  const { email, turnstileToken } = req.body;
  try {
    const isTokenValid = await verifyTurnstileToken(turnstileToken);
    if (!isTokenValid) return res.status(400).json({ error: 'captcha_failed' });
    
    const [users]: any = await pool.query('SELECT id, partnerId FROM users WHERE email = ?', [email]);
    if (users.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const user = users[0];
    if (!user.partnerId) return res.status(400).json({ error: 'No partner associated with this account' });
    
    const reqId = crypto.randomUUID();
    await pool.query(
      'INSERT INTO password_reset_requests (id, userId, partnerId) VALUES (?, ?, ?)',
      [reqId, user.id, user.partnerId]
    );
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/forgot-password/pending', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const [requests]: any = await pool.query(
      'SELECT r.id, u.email as userEmail FROM password_reset_requests r JOIN users u ON r.userId = u.id WHERE r.partnerId = ? AND r.status = "pending"',
      [req.user.uid]
    );
    res.json(requests);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/forgot-password/approve', authenticateToken, async (req: AuthRequest, res) => {
  const { requestId } = req.body;
  try {
    const code = Math.floor(10000000 + Math.random() * 90000000).toString();
    const hashedCode = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + 30 * 60000);
    
    const [result]: any = await pool.query(
      'UPDATE password_reset_requests SET status = "approved", code = ?, expiresAt = ? WHERE id = ? AND partnerId = ? AND status = "pending"',
      [hashedCode, expiresAt, requestId, req.user.uid]
    );
    
    if (result.affectedRows === 0) return res.status(400).json({ error: 'Request not found or already processed' });
    
    res.json({ code });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/forgot-password/reset-with-code', async (req, res) => {
  const { email, code, newPassword } = req.body;
  try {
    const [users]: any = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (users.length === 0) return res.status(400).json({ error: 'Invalid request' });
    const userId = users[0].id;
    
    const [requests]: any = await pool.query(
      'SELECT id, code, expiresAt FROM password_reset_requests WHERE userId = ? AND status = "approved" ORDER BY createdAt DESC LIMIT 1',
      [userId]
    );
    if (requests.length === 0) return res.status(400).json({ error: 'No approved request found' });
    
    const request = requests[0];
    if (new Date() > new Date(request.expiresAt)) {
      return res.status(400).json({ error: 'Code expired' });
    }
    
    const validCode = await bcrypt.compare(code, request.code);
    if (!validCode) return res.status(400).json({ error: 'Invalid code' });
    
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, userId]);
    await pool.query('UPDATE password_reset_requests SET status = "used" WHERE id = ?', [request.id]);
    
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/forgot-password/reset-with-key', async (req, res) => {
  const { email, recoveryKey, newPassword } = req.body;
  try {
    const [users]: any = await pool.query('SELECT id, recoveryKey FROM users WHERE email = ?', [email]);
    if (users.length === 0 || !users[0].recoveryKey) return res.status(400).json({ error: 'Invalid recovery key' });
    
    const validKey = await bcrypt.compare(recoveryKey, users[0].recoveryKey);
    if (!validKey) return res.status(400).json({ error: 'Invalid recovery key' });
    
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password = ?, recoveryKey = NULL WHERE id = ?', [hashedPassword, users[0].id]);
    
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/recovery-key/check', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const [users]: any = await pool.query('SELECT recoveryKey FROM users WHERE id = ?', [req.user.uid]);
    if (users.length === 0) return res.sendStatus(404);
    res.json({ hasKey: !!users[0].recoveryKey });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/recovery-key/generate', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const key = generateRecoveryKey();
    const hashedKey = await bcrypt.hash(key, 10);
    await pool.query('UPDATE users SET recoveryKey = ? WHERE id = ?', [hashedKey, req.user.uid]);
    res.json({ key });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
