import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const user = await db.getUserById(req.user.uid);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const partnerId = user.partnerId;

    if (!partnerId) {
      return res.json([]);
    }

    const secrets = await db.getSecretsBetweenCouple(req.user.uid, partnerId);
    res.json(secrets);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { type, content, requirementTime } = req.body;

    if (!type || !content || requirementTime === undefined) {
      return res.status(400).json({ error: 'Missing fields' });
    }

    const user = await db.getUserById(req.user.uid);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const partnerId = user.partnerId;

    if (!partnerId) {
      return res.status(400).json({ error: 'Partner not linked' });
    }

    const id = uuidv4();
    const newSecret = await db.createSecret({
      id,
      authorId: req.user.uid,
      targetId: partnerId,
      type,
      content,
      requirementTime: Number(requirementTime),
    });

    res.json(newSecret);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const secret = await db.getSecretById(id);

    if (!secret) {
      return res.status(404).json({ error: 'Secret not found' });
    }

    if (secret.authorId !== req.user.uid) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    await db.deleteSecret(id);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
