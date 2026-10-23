import { Request, Response, NextFunction } from 'express';
import { verifyJwt } from '../jwt';
import { resolveJwtSecret } from '../security/auth-utils';
import { db } from '../db';

export interface AuthRequest extends Request {
  user?: any;
}

export const authenticateToken = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let jwtSecret: string;
  try {
    // Fail closed: a missing/weak JWT_SECRET is a server misconfiguration,
    // never a reason to fall back to a well-known default secret.
    jwtSecret = resolveJwtSecret(process.env);
  } catch (error: any) {
    console.error(
      '[auth] JWT secret is not configured correctly:',
      error?.message || error
    );
    return res.status(500).json({ error: 'Server misconfiguration' });
  }

  try {
    const user = await verifyJwt(token, jwtSecret);
    if (!user || typeof user.uid !== 'string' || user.uid.trim() === '') {
      return res.status(403).json({ error: 'Invalid token' });
    }

    // A password change / reset rotates the stored token version nonce. A
    // token whose `tv` claim differs from the stored nonce was issued before
    // that rotation and must be rejected. `getUserTokenVersion` returns null
    // on a database that does not know the column yet - the check is then
    // skipped (graceful degradation).
    const storedTokenVersion = await db.getUserTokenVersion(user.uid, process.env);
    if (storedTokenVersion && storedTokenVersion !== String(user.tv ?? '')) {
      return res.status(403).json({ error: 'Token has been revoked' });
    }

    req.user = user;
    next();
  } catch {
    return res.status(403).json({ error: 'Invalid token' });
  }
};
