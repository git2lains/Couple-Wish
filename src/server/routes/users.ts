import express from 'express';
import pool from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import archiverPkg from 'archiver';
import archiverZipEncryptedPkg from 'archiver-zip-encrypted';
import multerPkg from 'multer';
import unzipperPkg from 'unzipper';

const archiver: any = (archiverPkg as any).default || archiverPkg;
const archiverZipEncrypted: any = (archiverZipEncryptedPkg as any).default || archiverZipEncryptedPkg;
const multer: any = (multerPkg as any).default || multerPkg;
const unzipper: any = (unzipperPkg as any).default || unzipperPkg;

// Register the encrypted zip format
archiver.registerFormat('zip-encrypted', archiverZipEncrypted);

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

router.post('/pair', authenticateToken, async (req: AuthRequest, res) => {
  const { partnerUid } = req.body;
  const myUid = req.user.uid;

  if (myUid === partnerUid) {
    return res.status(400).json({ error: "Cannot pair with yourself" });
  }

  try {
    const [partnerResult]: any = await pool.query('SELECT id FROM users WHERE id = ?', [partnerUid]);
    if (partnerResult.length === 0) {
      return res.status(404).json({ error: "Partner ID not found" });
    }

    // Update both: me -> partner
    await pool.query('UPDATE users SET partnerId = ? WHERE id = ?', [partnerUid, myUid]);
    // Partner -> me (bidirectional)
    await pool.query('UPDATE users SET partnerId = ? WHERE id = ?', [myUid, partnerUid]);

    res.json({ success: true, partnerId: partnerUid });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/export', authenticateToken, async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  try {
    const [userRows]: any = await pool.query('SELECT email, partnerId FROM users WHERE id = ?', [userId]);
    const userEmail = userRows[0]?.email;
    const partnerId = userRows[0]?.partnerId;
    
    let partnerEmail = "";
    if (partnerId) {
      const [partnerRows]: any = await pool.query('SELECT email FROM users WHERE id = ?', [partnerId]);
      partnerEmail = partnerRows[0]?.email || "";
    }

    const [wishes]: any = await pool.query('SELECT * FROM wishes WHERE creatorId = ? OR creatorId = ?', [userId, partnerId || '']);
    const [logs]: any = await pool.query('SELECT * FROM fulfillment_logs WHERE authorId = ? OR authorId = ?', [userId, partnerId || '']);
    const [secretsRows]: any = await pool.query('SELECT * FROM secrets WHERE authorId = ? OR authorId = ?', [userId, partnerId || '']);
    
    const innerArchive = archiver('zip', { zlib: { level: 0 } });
    const outerArchive = archiver('zip-encrypted', {
      zlib: { level: 8 },
      encryptionMethod: 'zip20',
      password: process.env.BACKUP_PASSWORD || 'default_password'
    });

    res.attachment(`backup_${new Date().getTime()}.zip`);
    outerArchive.pipe(res);
    
    outerArchive.append(innerArchive, { name: 'backup_data.zip' });

    innerArchive.append(JSON.stringify({ emails: [userEmail, partnerEmail].filter(Boolean) }), { name: 'emails.json' });

    const fs = require('fs');
    const path = require('path');
    
    const extractMedia = (items: any[], prefix: string) => {
      return items.map((item: any) => {
        if ((item.type === 'image' || item.type === 'video') && item.content && item.content.startsWith('data:')) {
          const matches = item.content.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
          if (matches) {
            const mimeType = matches[1];
            const ext = mimeType.split('/')[1] || 'bin';
            const fileName = `media/${prefix}_${item.id}.${ext}`;
            innerArchive.append(Buffer.from(matches[2], 'base64'), { name: fileName });
            return { ...item, content: fileName };
          }
        } else if ((item.type === 'image' || item.type === 'video') && item.content && item.content.startsWith('/uploads/')) {
          const fileName = item.content.split('/').pop();
          if (fileName) {
            const filePath = path.join(process.cwd(), 'uploads', fileName);
            if (fs.existsSync(filePath)) {
              innerArchive.append(fs.createReadStream(filePath), { name: `media/${fileName}` });
              return { ...item, content: `media/${fileName}` };
            }
          }
        }
        return item;
      });
    };

    const sanitizedLogs = extractMedia(logs, 'log');
    const sanitizedSecrets = extractMedia(secretsRows, 'secret');

    innerArchive.append(JSON.stringify(wishes, null, 2), { name: 'wishes.json' });
    innerArchive.append(JSON.stringify(sanitizedLogs, null, 2), { name: 'logs.json' });
    innerArchive.append(JSON.stringify(sanitizedSecrets, null, 2), { name: 'secrets.json' });

    innerArchive.finalize();
    await outerArchive.finalize();
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/import', authenticateToken, upload.single('file'), async (req: AuthRequest, res) => {
  const userId = req.user.uid;
  if (!req.file) return res.status(400).json({ error: "No backup file uploaded" });

  try {
    let zip = await unzipper.Open.buffer(req.file.buffer);
    const password = process.env.BACKUP_PASSWORD || 'default_password';
    
    // Check if it's the new nested zip format wrapper
    if (zip.files.length === 1 && zip.files[0].path === 'backup_data.zip') {
      let innerZipBuffer;
      try {
        innerZipBuffer = await zip.files[0].buffer();
      } catch (e) {
        innerZipBuffer = await zip.files[0].buffer(password);
      }
      zip = await unzipper.Open.buffer(innerZipBuffer);
    }
    
    let emailsFile, wishesFile, logsFile, secretsFile;
    const mediaFiles: Record<string, string> = {};

    for (const file of zip.files) {
      if (file.path === 'emails.json') emailsFile = file;
      else if (file.path === 'wishes.json') wishesFile = file;
      else if (file.path === 'logs.json') logsFile = file;
      else if (file.path === 'secrets.json') secretsFile = file;
      else if (file.path.startsWith('media/')) mediaFiles[file.path] = file.path;
    }

    if (!emailsFile || !wishesFile || !logsFile) {
      return res.status(400).json({ error: "Invalid or corrupted backup file (missing JSON files)" });
    }

    const safeBuffer = async (file: any, pwd: string) => {
      try {
        return await file.buffer();
      } catch(e) {
        return await file.buffer(pwd);
      }
    };

    const emailBuf = await safeBuffer(emailsFile, password);
    const emailsData = JSON.parse(emailBuf.toString());
    const requiredEmails = emailsData.emails || [];

    // Verify emails match the current user/partner
    if (requiredEmails.length > 0) {
      const [currentUserInfo]: any = await pool.query('SELECT email, partnerId FROM users WHERE id = ?', [userId]);
      const currentUserEmail = currentUserInfo[0]?.email;
      const currentPartnerId = currentUserInfo[0]?.partnerId;
      let currentPartnerEmail = "";
      if (currentPartnerId) {
        const [partnerInfo]: any = await pool.query('SELECT email FROM users WHERE id = ?', [currentPartnerId]);
        currentPartnerEmail = partnerInfo[0]?.email || "";
      }
      
      const allowedEmails = [currentUserEmail, currentPartnerEmail].filter(Boolean);
      const unauthorizedEmails = requiredEmails.filter((e: string) => !allowedEmails.includes(e));
      
      if (unauthorizedEmails.length > 0) {
        return res.status(403).json({ error: "import_unauthorized" });
      }
    }

    const wishesBuf = await safeBuffer(wishesFile, password);
    const wishes = JSON.parse(wishesBuf.toString());
    const logsBuf = await safeBuffer(logsFile, password);
    const logs = JSON.parse(logsBuf.toString());
    const secretsBuf = secretsFile ? await safeBuffer(secretsFile, password) : Buffer.from('[]');
    const secrets = JSON.parse(secretsBuf.toString());

    const fs = require('fs');
    const path = require('path');
    const crypto = require('crypto');
    const uploadDir = path.join(process.cwd(), 'uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    // Decode media
    const decodeMedia = async (items: any[]) => {
      for (let item of items) {
        if (item.content && item.content.startsWith('media/')) {
          const fileEntry = zip.files.find((f: any) => f.path === item.content);
          if (fileEntry) {
            const mediaBuf = await safeBuffer(fileEntry, password);
            const ext = item.content.split('.').pop() || 'png';
            const newFileName = `${crypto.randomUUID()}.${ext}`;
            const filePath = path.join(uploadDir, newFileName);
            fs.writeFileSync(filePath, mediaBuf);
            item.content = `/uploads/${newFileName}`;
          }
        }
      }
    };
    
    await decodeMedia(logs);
    await decodeMedia(secrets);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      
      // Determine user ID mapping
      const oldUserIds = new Set<string>();
      wishes.forEach((w: any) => oldUserIds.add(w.creatorId));
      logs.forEach((l: any) => oldUserIds.add(l.authorId));
      secrets.forEach((s: any) => { oldUserIds.add(s.authorId); oldUserIds.add(s.targetId); });
      
      const [currentUser]: any = await connection.query('SELECT id, partnerId FROM users WHERE id = ?', [userId]);
      const currentPartnerId = currentUser[0]?.partnerId;
      
      let mappedCreatorCount = 0;
      // Default id mapper (assumes old ids match new ones if not mapped explicitly)
      // If we only have 1 old ID and it doesn't match current userId, map it to current user.
      const oldIdsArray = Array.from(oldUserIds);
      const idMap: Record<string, string> = {};
      if (oldIdsArray.length === 1 && oldIdsArray[0] !== userId) {
        idMap[oldIdsArray[0]] = userId;
        console.log("Mapped single old ID to current User ID");
      } else if (oldIdsArray.length === 2 && currentPartnerId) {
        // If we have 2 old IDs, one goes to userId, one goes to partnerId.
        // We guess that the one with most wishes is the current user (this is a heuristic).
        let id1Count = wishes.filter((w: any) => w.creatorId === oldIdsArray[0]).length;
        let id2Count = wishes.filter((w: any) => w.creatorId === oldIdsArray[1]).length;
        if (id1Count >= id2Count) {
          idMap[oldIdsArray[0]] = userId;
          idMap[oldIdsArray[1]] = currentPartnerId;
        } else {
          idMap[oldIdsArray[0]] = currentPartnerId;
          idMap[oldIdsArray[1]] = userId;
        }
        console.log("Mapped two old IDs to userId and partnerId");
      }

      const mapId = (id: string) => idMap[id] || id;

      console.log(`Starting DB inserts. Wishes: ${wishes.length}, Logs: ${logs.length}, Secrets: ${secrets.length}`);

      let wCount = 0;
      for (const w of wishes) {
        const creatorId = mapId(w.creatorId);
        await connection.query(`
          INSERT INTO wishes (id, creatorId, title, description, category, priority, tags, estimatedTime, estimatedCost, status, createdAt, actualTime, actualCost)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET 
            title=excluded.title, description=excluded.description, category=excluded.category, priority=excluded.priority, tags=excluded.tags, estimatedTime=excluded.estimatedTime, estimatedCost=excluded.estimatedCost, status=excluded.status, actualTime=excluded.actualTime, actualCost=excluded.actualCost, creatorId=excluded.creatorId
        `, [w.id, creatorId, w.title, w.description, w.category, w.priority, w.tags, w.estimatedTime, w.estimatedCost, w.status, w.createdAt || new Date().toISOString(), w.actualTime, w.actualCost]);
        wCount++;
      }
      
      let lCount = 0;
      for (const l of logs) {
        const authorId = mapId(l.authorId);
        await connection.query(`
          INSERT INTO fulfillment_logs (id, wishId, authorId, type, content, isPublic, showInMemories, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            content=excluded.content, isPublic=excluded.isPublic, showInMemories=excluded.showInMemories, authorId=excluded.authorId
        `, [l.id, l.wishId, authorId, l.type, l.content, l.isPublic, l.showInMemories, l.createdAt || new Date().toISOString()]);
        lCount++;
      }

      let sCount = 0;
      for (const s of secrets) {
        const authorId = mapId(s.authorId);
        const targetId = mapId(s.targetId);
        await connection.query(`
          INSERT INTO secrets (id, authorId, targetId, type, content, requirementTime, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            content=excluded.content, requirementTime=excluded.requirementTime, authorId=excluded.authorId, targetId=excluded.targetId
        `, [s.id, authorId, targetId, s.type, s.content, s.requirementTime, s.createdAt || new Date().toISOString()]);
        sCount++;
      }
      
      await connection.commit();
      console.log(`Import successful: ${wCount} wishes, ${lCount} logs, ${sCount} secrets.`);
      res.json({ success: true, message: "Import successful" });
    } catch (dbError: any) {
      console.error("Import DB Error:", dbError);
      await connection.rollback();
      throw dbError;
    } finally {
      connection.release();
    }
  } catch (error: any) {
    if (error.message && error.message.includes('password') || error.message.includes('signature')) {
      return res.status(403).json({ error: "Invalid backup file or password" });
    }
    res.status(500).json({ error: error.message });
  }
});

export default router;
