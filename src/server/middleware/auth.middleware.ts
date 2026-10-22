import { Request, Response, NextFunction } from 'express';
import { verifyJwt } from '../jwt';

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

  if (!token) return res.sendStatus(401);

  const jwtSecret = process.env.JWT_SECRET || 'supersecret_jwt_key_here';

  try {
    const user = await verifyJwt(token, jwtSecret);
    req.user = user;
    next();
  } catch {
    return res.sendStatus(403);
  }
};
