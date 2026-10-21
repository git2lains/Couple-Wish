import express from 'express';
import crypto from 'crypto';
import pool from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const [user]: any = await pool.query('SELECT partnerId FROM users WHERE id = ?', [userId]);
    const partnerId = user[0]?.partnerId;

    let query = 'SELECT * FROM wishes WHERE creatorId = ?';
    let params: any[] = [userId];

    if (partnerId) {
      query = 'SELECT * FROM wishes WHERE creatorId = ? OR creatorId = ?';
      params.push(partnerId);
    }

    query += ' ORDER BY createdAt DESC';

    const [wishes]: any = await pool.query(query, params);
    
    // Parse JSON tags
    const parsedWishes = wishes.map((w: any) => ({
      ...w,
      tags: typeof w.tags === 'string' ? JSON.parse(w.tags) : w.tags
    }));

    res.json(parsedWishes);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Get all memories
router.get('/timeline/memories', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const [user]: any = await pool.query('SELECT partnerId FROM users WHERE id = ?', [userId]);
    const partnerId = user[0]?.partnerId;

    let queryStr = `
      SELECT l.*, w.status as wishStatus, w.createdAt as wishCreatedAt 
      FROM fulfillment_logs l 
      JOIN wishes w ON w.id = l.wishId 
      WHERE l.authorId = ? AND l.type IN ('image', 'video')
      ORDER BY l.createdAt DESC
    `;
    let queryParams = [userId];

    if (partnerId) {
      queryStr = `
        SELECT l.*, w.status as wishStatus, w.createdAt as wishCreatedAt 
        FROM fulfillment_logs l 
        JOIN wishes w ON w.id = l.wishId 
        WHERE (l.authorId = ? OR l.authorId = ?) AND l.type IN ('image', 'video')
        ORDER BY l.createdAt DESC
      `;
      queryParams.push(partnerId);
    }

    const [logs]: any = await pool.query(queryStr, queryParams);

    // Filter out partner's logs that are not public (unless wish is fulfilled)
    const visibleLogs = logs.filter((log: any) => {
      if (log.authorId !== userId && !log.isPublic && log.wishStatus !== 'fulfilled') return false;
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
  const id = crypto.randomUUID();

  try {
    await pool.query(
      'INSERT INTO wishes (id, creatorId, title, description, category, priority, tags, estimatedTime, estimatedCost, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, userId, title, description, category, priority, JSON.stringify(tags || []), estimatedTime || 0, estimatedCost || 0, 'pending']
    );

    res.json({ id });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const [wishes]: any = await pool.query('SELECT * FROM wishes WHERE id = ?', [req.params.id]);
    if (wishes.length === 0) return res.status(404).json({ error: 'Wish not found' });

    const wish = wishes[0];
    wish.tags = typeof wish.tags === 'string' ? JSON.parse(wish.tags) : wish.tags;
    res.json(wish);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/:id/status', authenticateToken, async (req: AuthRequest, res) => {
  const { status, actualTime, actualCost } = req.body;
  try {
    const [wishes]: any = await pool.query('SELECT creatorId, createdAt FROM wishes WHERE id = ?', [req.params.id]);
    if (wishes.length > 0) {
      const wish = wishes[0];
      if (status === 'fulfilled' && wish.creatorId !== req.user.uid) {
        return res.status(403).json({ error: 'Only creator can mark as fulfilled' });
      }
    }
    
    let query = 'UPDATE wishes SET status = ?';
    let params: any[] = [status];
    
    if (actualTime !== undefined) {
       query += ', actualTime = ?';
       params.push(actualTime);
    }
    if (actualCost !== undefined) {
       query += ', actualCost = ?';
       params.push(actualCost);
    }
    query += ' WHERE id = ?';
    params.push(req.params.id);

    await pool.query(query, params);

    // If fulfilled, force all logs of this wish to be public so they cannot be hidden from partner
    if (status === 'fulfilled') {
      await pool.query('UPDATE fulfillment_logs SET isPublic = TRUE WHERE wishId = ?', [req.params.id]);
    }
    
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const [wishes]: any = await pool.query('SELECT * FROM wishes WHERE id = ?', [req.params.id]);
    if (wishes.length === 0) return res.status(404).json({ error: 'Wish not found' });
    
    if (wishes[0].creatorId !== req.user.uid) {
      return res.status(403).json({ error: 'Only the creator can delete this wish' });
    }

    await pool.query('DELETE FROM fulfillment_logs WHERE wishId = ?', [req.params.id]);
    await pool.query('DELETE FROM wishes WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Logs
router.get('/:id/logs', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const [wishes]: any = await pool.query('SELECT status FROM wishes WHERE id = ?', [req.params.id]);
    const wishStatus = wishes[0]?.status;

    const [logs]: any = await pool.query('SELECT * FROM fulfillment_logs WHERE wishId = ? ORDER BY createdAt ASC', [req.params.id]);
    
    const maskedLogs = logs.map((log: any) => {
      if (!log.isPublic && log.authorId !== req.user.uid && wishStatus !== 'fulfilled') {
        return {
          ...log,
          content: 'hidden_content_placeholder',
          isHiddenForPartner: true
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
  const { type, content } = req.body; // In a real app we'd handle file upload to disk/S3 here
  const authorId = req.user.uid;
  const id = crypto.randomUUID();

  try {
    await pool.query(
      'INSERT INTO fulfillment_logs (id, wishId, authorId, type, content, isPublic, showInMemories) VALUES (?, ?, ?, ?, ?, FALSE, TRUE)',
      [id, req.params.id, authorId, type, content]
    );
    res.json({ id });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/logs/:logId', authenticateToken, async (req: AuthRequest, res) => {
  const { isPublic, showInMemories } = req.body;
  try {
    const [logs]: any = await pool.query('SELECT authorId FROM fulfillment_logs WHERE id = ?', [req.params.logId]);
    if (logs.length === 0) return res.status(404).json({ error: 'Log not found' });
    if (logs[0].authorId !== req.user.uid) return res.status(403).json({ error: 'Not authorized' });

    let updates = [];
    let params = [];
    if (isPublic !== undefined) {
      updates.push('isPublic = ?');
      params.push(isPublic);
    }
    if (showInMemories !== undefined) {
      updates.push('showInMemories = ?');
      params.push(showInMemories);
    }
    
    if (updates.length > 0) {
      params.push(req.params.logId);
      await pool.query(`UPDATE fulfillment_logs SET ${updates.join(', ')} WHERE id = ?`, params);
    }
    
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
