import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

const SECRET_TYPES = ['text', 'image', 'video'];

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
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { type, content, requirementTime } = req.body;

    if (!type || !content || requirementTime === undefined) {
      return res.status(400).json({ error: 'Missing fields' });
    }

    if (!SECRET_TYPES.includes(type)) {
      return res.status(400).json({ error: 'Invalid secret type' });
    }

    if (typeof content !== 'string' || content.trim() === '') {
      return res.status(400).json({ error: 'Secret content is required' });
    }

    const parsedRequirementTime = Number(requirementTime);
    if (!Number.isFinite(parsedRequirementTime) || parsedRequirementTime < 0) {
      return res.status(400).json({ error: 'Invalid requirementTime' });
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
      requirementTime: parsedRequirementTime,
    });

    res.json(newSecret);
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const secret = await db.getSecretById(id);

    if (!secret) {
      return res.status(404).json({ error: 'Secret not found' });
    }

    // Only the author may delete a secret.
    if (secret.authorId !== req.user.uid) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    // The secret must belong to the couple of the requesting user.
    const user = await db.getUserById(req.user.uid);
    const allowedIds = [req.user.uid, user?.partnerId].filter(Boolean).map(String);
    if (!allowedIds.includes(String(secret.targetId))) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    await db.deleteSecret(id);
    res.json({ success: true });
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
