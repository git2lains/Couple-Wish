import express from 'express';
import multerPkg from 'multer';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { buildBackupZipBuffer, importBackupZipBuffer } from '../worker-app';
import { parseLegacyZipEntries } from '../legacy-zip';

const multer: any = (multerPkg as any).default || multerPkg;

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

router.post('/pair', authenticateToken, async (req: AuthRequest, res) => {
  const { partnerUid } = req.body;
  const myUid = req.user.uid;

  if (myUid === partnerUid) {
    return res.status(400).json({ error: 'Cannot pair with yourself' });
  }

  try {
    const partner = await db.getUserById(partnerUid);
    if (!partner) {
      return res.status(404).json({ error: 'Partner ID not found' });
    }

    // Update both: me -> partner
    await db.updateUser(myUid, { partnerId: partnerUid });
    // Partner -> me (bidirectional)
    await db.updateUser(partnerUid, { partnerId: myUid });

    res.json({ success: true, partnerId: partnerUid });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/export', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const zipBytes = await buildBackupZipBuffer(userId, process.env);
    res.attachment(`backup_${Date.now()}.zip`);
    res.setHeader('Content-Type', 'application/zip');
    res.send(Buffer.from(zipBytes));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post(
  '/import',
  authenticateToken,
  upload.single('file'),
  async (req: AuthRequest, res) => {
    const userId = req.user.uid;
    if (!req.file) return res.status(400).json({ error: 'No backup file uploaded' });

    try {
      const result = await importBackupZipBuffer(
        userId,
        new Uint8Array(req.file.buffer),
        process.env,
        parseLegacyZipEntries
      );
      res.status(result.status).json(result.body);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }
);

export default router;
