import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import pool from '../db';

const router = express.Router();

const uploadDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

interface UploadRequest extends AuthRequest {
  username?: string;
  file?: Express.Multer.File;
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req: UploadRequest, file, cb) {
    const ext = path.extname(file.originalname);
    const username = req.username || 'user';
    const timestamp = Date.now();
    cb(null, `${username}_${timestamp}${ext}`);
  }
});

const upload = multer({ storage: storage });

router.post('/', authenticateToken, async (req: UploadRequest, res, next) => {
  try {
    const [users]: any = await pool.query('SELECT nickname FROM users WHERE id = ?', [req.user?.uid]);
    if (users.length > 0 && users[0].nickname) {
      // Replace safe characters, keep chinese, alphabet, numbers.
      req.username = users[0].nickname.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_]/g, '_'); 
    }
  } catch (e) {
    console.error('Error fetching username for upload:', e);
  }
  next();
}, upload.single('file'), (req: UploadRequest, res: any) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const fileUrl = `/uploads/${req.file.filename}`;
  res.json({ url: fileUrl });
});

export default router;
