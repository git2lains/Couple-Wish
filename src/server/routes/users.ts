import express from 'express';
import multerPkg from 'multer';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { handlePairAccept, handlePairCancel, handlePairRequest } from '../security/pairing';
import { getClientIp, limitGenericRequest, limitPairAttempt } from '../security/rate-limit';
import { MAX_UPLOAD_BYTES } from '../security/upload-policy';
import { buildBackupZipBuffer, importBackupZipBuffer } from '../worker-app';
import { parseLegacyZipEntries } from '../legacy-zip';

const multer: any = (multerPkg as any).default || multerPkg;

const router = express.Router();
// The backup archive is buffered in RAM and afterwards processed by a
// PBKDF2 key derivation, so an unbounded upload is a memory/CPU DoS.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

/** Applies a rate limit and answers with 429 when the budget is exhausted. */
function allowRequest(
  res: express.Response,
  result: { ok: boolean; retryAfterSeconds: number },
  message = 'Too many requests. Please try again later.'
): boolean {
  if (result.ok) return true;
  res.setHeader('Retry-After', String(result.retryAfterSeconds));
  res.status(429).json({ error: message, retryAfter: result.retryAfterSeconds });
  return false;
}


// ---------------------------------------------------------------------------
// Pairing (consent based handshake - the code is the consent artifact)
// ---------------------------------------------------------------------------

// The legacy `POST /api/users/pair` (body: { partnerUid }) is gone: it let
// anybody who learned a user id unilaterally hijack that account's pairing,
// and therefore its wishes, logs and secrets. Kept as an explicit 410 so
// that old clients get a helpful JSON answer instead of an HTML 404.
router.post('/pair', authenticateToken, (_req: AuthRequest, res) => {
  res.status(410).json({
    error:
      "This endpoint was removed. Use POST /api/users/pair/request to generate a pairing code and POST /api/users/pair/accept to accept your partner's code.",
  });
});

router.post('/pair/request', authenticateToken, async (req: AuthRequest, res) => {
  if (
    !allowRequest(
      res,
      limitPairAttempt(getClientIp(req.headers, req.ip), req.user?.uid)
    )
  ) {
    return;
  }
  const result = await handlePairRequest(req.user.uid, process.env);
  res.status(result.status).json(result.body);
});

router.post('/pair/accept', authenticateToken, async (req: AuthRequest, res) => {
  if (
    !allowRequest(
      res,
      limitPairAttempt(getClientIp(req.headers, req.ip), req.user?.uid)
    )
  ) {
    return;
  }
  const { code } = req.body || {};
  if (typeof code !== 'string' || code.trim() === '') {
    return res.status(400).json({ error: 'Pairing code is required' });
  }

  const result = await handlePairAccept(req.user.uid, code, process.env);
  res.status(result.status).json(result.body);
});

router.post('/pair/cancel', authenticateToken, async (req: AuthRequest, res) => {
  const result = await handlePairCancel(req.user.uid, process.env);
  res.status(result.status).json(result.body);
});

router.get('/export', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    if (
      !allowRequest(
        res,
        limitGenericRequest(getClientIp(req.headers, req.ip), userId)
      )
    ) {
      return;
    }
    const zipBytes = await buildBackupZipBuffer(userId, process.env);
    res.attachment(`backup_${Date.now()}.zip`);
    res.setHeader('Content-Type', 'application/zip');
    res.send(Buffer.from(zipBytes));
  } catch (error: any) {
    console.error('[api] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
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

      if (result.status >= 400) {
        return res.status(result.status).json(result.body);
      }

      // Rows of foreign accounts are dropped by the import - report how many.
      res.status(200).json({
        success: true,
        message: 'Import successful',
        dropped: Number(result.body?.dropped ?? 0),
      });
    } catch (error: any) {
      console.error('[api] request failed:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

export default router;
