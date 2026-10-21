import express from 'express';
import pool from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import crypto from 'crypto';

const router = express.Router();

router.get('/', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const [users]: any = await pool.query('SELECT partnerId FROM users WHERE id = ?', [req.user.uid]);
    if (!users || users.length === 0) return res.status(404).json({ error: 'User not found' });
    const partnerId = users[0].partnerId;

    if (!partnerId) {
      return res.json([]);
    }

    const [secrets]: any = await pool.query(
      `SELECT * FROM secrets WHERE 
       (authorId = ? AND targetId = ?) OR 
       (authorId = ? AND targetId = ?)
       ORDER BY createdAt DESC`,
      [req.user.uid, partnerId, partnerId, req.user.uid]
    );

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

    const [users]: any = await pool.query('SELECT partnerId FROM users WHERE id = ?', [req.user.uid]);
    if (!users || users.length === 0) return res.status(404).json({ error: 'User not found' });
    const partnerId = users[0].partnerId;

    if (!partnerId) {
      return res.status(400).json({ error: 'Partner not linked' });
    }

    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO secrets (id, authorId, targetId, type, content, requirementTime)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, req.user.uid, partnerId, type, content, requirementTime]
    );

    const [newSecret]: any = await pool.query('SELECT * FROM secrets WHERE id = ?', [id]);
    res.json(newSecret[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const [secrets]: any = await pool.query('SELECT authorId FROM secrets WHERE id = ?', [id]);
    
    if (!secrets || secrets.length === 0) {
      return res.status(404).json({ error: 'Secret not found' });
    }

    if (secrets[0].authorId !== req.user.uid) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    await pool.query('DELETE FROM secrets WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
