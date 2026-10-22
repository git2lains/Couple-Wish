import express from 'express';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const user = await db.getUserById(userId);
    const partnerId = user?.partnerId;

    const wishes = await db.getWishesForUsers(partnerId ? [userId, partnerId] : [userId]);

    let partnerTime = 0;
    let partnerCost = 0;
    let fulfilledForMe = 0;

    let myTime = 0;
    let myCost = 0;
    let fulfilledByMe = 0;

    wishes.forEach((w: any) => {
      if (w.status === 'fulfilled') {
        if (w.creatorId === userId) {
          partnerTime += w.actualTime != null ? Number(w.actualTime) : Number(w.estimatedTime || 0);
          partnerCost +=
            w.actualCost != null
              ? parseFloat(String(w.actualCost))
              : parseFloat(String(w.estimatedCost || 0));
          fulfilledForMe += 1;
        } else if (w.creatorId === partnerId) {
          myTime += w.actualTime != null ? Number(w.actualTime) : Number(w.estimatedTime || 0);
          myCost +=
            w.actualCost != null
              ? parseFloat(String(w.actualCost))
              : parseFloat(String(w.estimatedCost || 0));
          fulfilledByMe += 1;
        }
      }
    });

    res.json({
      partnerTime,
      partnerCost,
      fulfilledForMe,
      myTime,
      myCost,
      fulfilledByMe,
    });
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
