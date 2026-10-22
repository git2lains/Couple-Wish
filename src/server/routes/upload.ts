import express from 'express';
import multer from 'multer';
import path from 'path';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { db } from '../db';
import { uploadToR2, guessContentType } from '../r2';

const router = express.Router();

interface UploadRequest extends AuthRequest {
  file?: Express.Multer.File;
}

const upload = multer({ storage: multer.memoryStorage() });

router.post(
  '/',
  authenticateToken,
  upload.single('file'),
  async (req: UploadRequest, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    try {
      let username = 'user';
      try {
        const user = await db.getUserById(req.user?.uid);
        if (user && user.nickname) {
          username = user.nickname.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_]/g, '_');
        }
      } catch (e) {
        console.error('Error fetching username for upload:', e);
      }

      const ext = path.extname(req.file.originalname || '');
      const key = `${username}_${Date.now()}${ext}`;
      const contentType = req.file.mimetype || guessContentType(key);

      const fileUrl = await uploadToR2(
        process.env,
        key,
        new Uint8Array(req.file.buffer),
        contentType
      );

      res.json({ url: fileUrl });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }
);

export default router;
