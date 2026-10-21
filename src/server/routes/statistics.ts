import express from 'express';
import pool from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const [userResult]: any = await pool.query('SELECT partnerId FROM users WHERE id = ?', [userId]);
    const partnerId = userResult[0]?.partnerId;

    let params: any[] = [userId];
    let query = 'SELECT * FROM wishes WHERE creatorId = ?';
    if (partnerId) {
      query = 'SELECT * FROM wishes WHERE creatorId = ? OR creatorId = ?';
      params.push(partnerId);
    }
    const [wishes]: any[] = await pool.query(query, params);

    // Compute stats
    let partnerTime = 0;
    let partnerCost = 0;
    let fulfilledForMe = 0;

    let myTime = 0;
    let myCost = 0;
    let fulfilledByMe = 0;

    wishes.forEach((w: any) => {
      if (w.status === 'fulfilled') {
        if (w.creatorId === userId) {
          // My wish was fulfilled (by partner)
          partnerTime += w.actualTime != null ? w.actualTime : (w.estimatedTime || 0);
          partnerCost += w.actualCost != null ? parseFloat(w.actualCost) : (parseFloat(w.estimatedCost) || 0);
          fulfilledForMe += 1;
        } else if (w.creatorId === partnerId) {
          // Partner's wish was fulfilled (by me)
          myTime += w.actualTime != null ? w.actualTime : (w.estimatedTime || 0);
          myCost += w.actualCost != null ? parseFloat(w.actualCost) : (parseFloat(w.estimatedCost) || 0);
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
      fulfilledByMe
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
