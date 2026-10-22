import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const user = await db.getUserById(userId);
    const partnerId = user?.partnerId;

    const wishes = await db.getWishesForUsers(partnerId ? [userId, partnerId] : [userId]);
    res.json(wishes);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Get all memories
router.get('/timeline/memories', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const user = await db.getUserById(userId);
    const partnerId = user?.partnerId;

    const logs = await db.getMemoriesForUsers(partnerId ? [userId, partnerId] : [userId]);

    // Filter out partner's logs that are not public (unless wish is fulfilled)
    const visibleLogs = logs.filter((log: any) => {
      if (log.authorId !== userId && !log.isPublic && log.wishStatus !== 'fulfilled') {
        return false;
      }
      return true;
    });

    return res.json(visibleLogs);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  const { title, description, category, priority, tags, estimatedTime, estimatedCost } = req.body;
  const id = uuidv4();

  try {
    await db.createWish({
      id,
      creatorId: userId,
      title,
      description,
      category,
      priority,
      tags: tags || [],
      estimatedTime: estimatedTime || 0,
      estimatedCost: estimatedCost || 0,
      status: 'pending',
    });

    res.json({ id });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });
    res.json(wish);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/:id/status', authenticateToken, async (req: AuthRequest, res) => {
  const { status, actualTime, actualCost } = req.body;
  try {
    const wish = await db.getWishById(req.params.id);
    if (wish) {
      if (status === 'fulfilled' && wish.creatorId !== req.user.uid) {
        return res.status(403).json({ error: 'Only creator can mark as fulfilled' });
      }
    }

    await db.updateWishStatus(req.params.id, { status, actualTime, actualCost });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });

    if (wish.creatorId !== req.user.uid) {
      return res.status(403).json({ error: 'Only the creator can delete this wish' });
    }

    await db.deleteWish(req.params.id);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Logs
router.get('/:id/logs', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const wish = await db.getWishById(req.params.id);
    const wishStatus = wish?.status;

    const logs = await db.getLogsByWishId(req.params.id);

    const maskedLogs = logs.map((log: any) => {
      if (!log.isPublic && log.authorId !== req.user.uid && wishStatus !== 'fulfilled') {
        return {
          ...log,
          content: 'hidden_content_placeholder',
          isHiddenForPartner: true,
        };
      }
      return log;
    });

    res.json(maskedLogs);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/:id/logs', authenticateToken, async (req: AuthRequest, res) => {
  const { type, content } = req.body;
  const authorId = req.user.uid;
  const id = uuidv4();

  try {
    await db.createLog({
      id,
      wishId: req.params.id,
      authorId,
      type,
      content,
    });
    res.json({ id });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/logs/:logId', authenticateToken, async (req: AuthRequest, res) => {
  const { isPublic, showInMemories } = req.body;
  try {
    const log = await db.getLogById(req.params.logId);
    if (!log) return res.status(404).json({ error: 'Log not found' });
    if (log.authorId !== req.user.uid) return res.status(403).json({ error: 'Not authorized' });

    await db.updateLog(req.params.logId, { isPublic, showInMemories });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
