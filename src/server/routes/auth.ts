import express from 'express';
import bcrypt from 'bcryptjs';
import { signJwt } from '../jwt';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { verifyTurnstileToken, generateRecoveryKey } from '../worker-app';

const router = express.Router();

function getJwtSecret() {
  return process.env.JWT_SECRET || 'supersecret_jwt_key_here';
}

router.post('/register', async (req, res) => {
  const { email, password, nickname, turnstileToken } = req.body;
  try {
    const isTokenValid = await verifyTurnstileToken(
      turnstileToken,
      process.env,
      req.headers,
      req.body
    );
    if (!isTokenValid) {
      return res.status(400).json({ error: 'CAPTCHA verification failed' });
    }

    const existing = await db.getUserByEmail(email);
    if (existing) return res.status(400).json({ error: 'Email already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const id = uuidv4();

    await db.createUser({
      id,
      email,
      password: hashedPassword,
      nickname: nickname || 'User',
    });

    const token = await signJwt({ uid: id, email }, getJwtSecret());
    res.json({ token, user: { uid: id, email, nickname } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/login', async (req, res) => {
  const { email, password, turnstileToken } = req.body;
  try {
    const isTokenValid = await verifyTurnstileToken(
      turnstileToken,
      process.env,
      req.headers,
      req.body
    );
    if (!isTokenValid) {
      return res.status(400).json({ error: 'CAPTCHA verification failed' });
    }

    const user = await db.getUserByEmail(email);
    if (!user) return res.status(400).json({ error: 'Invalid credentials' });

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) return res.status(400).json({ error: 'Invalid credentials' });

    const token = await signJwt({ uid: user.id, email: user.email }, getJwtSecret());
    res.json({
      token,
      user: {
        uid: user.id,
        email: user.email,
        nickname: user.nickname,
        partnerId: user.partnerId,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/me', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user.uid;
    const user = await db.getUserById(userId);
    if (!user) return res.sendStatus(404);
    res.json({
      uid: user.id,
      email: user.email,
      nickname: user.nickname,
      partnerId: user.partnerId,
      createdAt: user.createdAt,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/password', authenticateToken, async (req: AuthRequest, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) return res.status(400).json({ error: 'Missing fields' });
  try {
    const user = await db.getUserById(req.user.uid);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const validPassword = await bcrypt.compare(oldPassword, user.password);
    if (!validPassword) return res.status(401).json({ error: 'Invalid old password' });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const updated = await db.updateUser(req.user.uid, { password: hashedPassword });
    if (!updated) {
      return res.status(400).json({ error: 'Failed to update password in database' });
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/forgot-password/request', async (req, res) => {
  const { email, turnstileToken } = req.body;
  try {
    const isTokenValid = await verifyTurnstileToken(
      turnstileToken,
      process.env,
      req.headers,
      req.body
    );
    if (!isTokenValid) return res.status(400).json({ error: 'CAPTCHA verification failed' });

    const user = await db.getUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (!user.partnerId) {
      return res.status(400).json({ error: 'No partner associated with this account' });
    }

    const reqId = uuidv4();
    await db.createPasswordResetRequest({
      id: reqId,
      userId: user.id,
      partnerId: user.partnerId,
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/forgot-password/pending', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const requests = await db.getPendingPasswordResetRequests(req.user.uid);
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

    const approved = await db.approvePasswordResetRequest({
      requestId,
      partnerId: req.user.uid,
      code: hashedCode,
      expiresAt,
    });

    if (!approved) {
      return res.status(400).json({ error: 'Request not found or already processed' });
    }

    res.json({ code });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/forgot-password/reset-with-code', async (req, res) => {
  const { email, code, newPassword } = req.body;
  try {
    const user = await db.getUserByEmail(email);
    if (!user) return res.status(400).json({ error: 'Invalid request' });

    const resetReq = await db.getLatestApprovedResetRequest(user.id);
    if (!resetReq) return res.status(400).json({ error: 'No approved request found' });

    if (new Date() > new Date(resetReq.expiresAt)) {
      return res.status(400).json({ error: 'Code expired' });
    }

    const validCode = await bcrypt.compare(code, resetReq.code);
    if (!validCode) return res.status(400).json({ error: 'Invalid code' });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.updateUser(user.id, { password: hashedPassword });
    await db.markResetRequestUsed(resetReq.id);

    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/forgot-password/reset-with-key', async (req, res) => {
  const { email, recoveryKey, newPassword } = req.body;
  try {
    const user = await db.getUserByEmail(email);
    if (!user || !user.recoveryKey) {
      return res.status(400).json({ error: 'Invalid recovery key' });
    }

    const validKey = await bcrypt.compare(recoveryKey, user.recoveryKey);
    if (!validKey) return res.status(400).json({ error: 'Invalid recovery key' });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.updateUser(user.id, { password: hashedPassword, recoveryKey: null });

    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/recovery-key/check', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const user = await db.getUserById(req.user.uid);
    if (!user) return res.sendStatus(404);
    res.json({ hasKey: !!user.recoveryKey });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/recovery-key/generate', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const key = generateRecoveryKey();
    const hashedKey = await bcrypt.hash(key, 10);
    await db.updateUser(req.user.uid, { recoveryKey: hashedKey });
    res.json({ key });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
