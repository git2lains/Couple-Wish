import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { uploadToR2 } from '../r2';
import { MAX_UPLOAD_BYTES, sanitizeUpload } from '../security/upload-policy';
import { getClientIp, limitUploadAttempt } from '../security/rate-limit';

const router = express.Router();

interface UploadRequest extends AuthRequest {
  file?: Express.Multer.File;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

router.post(
  '/',
  authenticateToken,
  upload.single('file'),
  async (req: UploadRequest, res: Response, next: NextFunction) => {
    const rate = limitUploadAttempt(getClientIp(req.headers, req.ip), req.user?.uid);
    if (!rate.ok) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      return res.status(429).json({
        error: 'Too many requests. Please try again later.',
        retryAfter: rate.retryAfterSeconds,
      });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const sanitized = sanitizeUpload({
      name: req.file.originalname,
      contentType: req.file.mimetype,
      size: req.file.size,
    });

    if (!sanitized.ok) {
      return res.status(400).json({ error: sanitized.error });
    }

    try {
      // Random key: the user nickname must never influence the storage path.
      const key = `${randomUUID()}${sanitized.extension}`;
      const fileUrl = await uploadToR2(
        process.env,
        key,
        new Uint8Array(req.file.buffer),
        sanitized.contentType
      );

      return res.json({ url: fileUrl });
    } catch (error: any) {
      // Never leak storage internals to the client.
      return res.status(500).json({ error: 'Failed to upload file' });
    }
  },
  (err: any, req: Request, res: Response, next: NextFunction) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File is too large (max 25 MB).' });
    }
    if (err && err.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ error: 'Only one file can be uploaded.' });
    }
    if (err && err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'Unexpected file field.' });
    }
    return next(err);
  }
);

export default router;
