import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { canModifyWish, canViewWish, canViewWishLogs } from '../security/access';

const router = express.Router();

const LOG_TYPES = ['text', 'image', 'video'];
const WISH_STATUSES = ['pending', 'in_progress', 'fulfilled'];

/** Loads the current user together with the partner id of the couple. */
async function loadCouple(userId: string): Promise<{ partnerId: string | null }> {
  const user = await db.getUserById(userId);
  return { partnerId: user?.partnerId ? String(user.partnerId) : null };
}

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const user = await db.getUserById(userId);
    const partnerId = user?.partnerId;

    const wishes = await db.getWishesForUsers(partnerId ? [userId, partnerId] : [userId]);
    res.json(wishes);
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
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
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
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
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const { partnerId } = await loadCouple(userId);
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });
    if (!canViewWish(wish, userId, partnerId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    res.json(wish);
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/:id/status', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  const { status, actualTime, actualCost } = req.body;
  try {
    const { partnerId } = await loadCouple(userId);
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });

    // Only the couple may touch a wish at all (the partner is the fulfiller
    // and marks it as in progress).
    if (!canViewWish(wish, userId, partnerId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Marking a wish as fulfilled stays reserved for its creator.
    if (status === 'fulfilled' && !canModifyWish(wish, userId)) {
      return res.status(403).json({ error: 'Only creator can mark as fulfilled' });
    }

    if (!WISH_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    await db.updateWishStatus(req.params.id, { status, actualTime, actualCost });
    res.json({ success: true });
  } catch (error: any) {
    console.error('[wishes] status update failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/:id', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const { partnerId } = await loadCouple(userId);
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });

    if (!canModifyWish(wish, userId) || !canViewWish(wish, userId, partnerId)) {
      return res.status(403).json({ error: 'Only the creator can delete this wish' });
    }

    await db.deleteWish(req.params.id);
    res.json({ success: true });
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Logs
router.get('/:id/logs', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const { partnerId } = await loadCouple(userId);
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });
    if (!canViewWishLogs(wish, userId, partnerId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const wishStatus = wish.status;
    const logs = await db.getLogsByWishId(req.params.id);

    const maskedLogs = logs.map((log: any) => {
      if (!log.isPublic && log.authorId !== userId && wishStatus !== 'fulfilled') {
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
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/:id/logs', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  const { type, content } = req.body;
  const authorId = userId;
  const id = uuidv4();

  try {
    const { partnerId } = await loadCouple(userId);
    const wish = await db.getWishById(req.params.id);
    if (!wish) return res.status(404).json({ error: 'Wish not found' });
    if (!canViewWishLogs(wish, userId, partnerId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (!LOG_TYPES.includes(type)) {
      return res.status(400).json({ error: 'Invalid log type' });
    }
    if (typeof content !== 'string' || content.trim() === '') {
      return res.status(400).json({ error: 'Log content is required' });
    }

    await db.createLog({
      id,
      wishId: req.params.id,
      authorId,
      type,
      content,
    });
    res.json({ id });
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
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
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
