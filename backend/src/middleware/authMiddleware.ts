import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config';

export interface AuthRequest extends Request {
  user?: {
    userId: string;
  };
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    req.user = { userId: decoded.userId };
    next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

/**
 * Ensures the authenticated user owns the resource identified by the
 * `:user_id` route param. Prevents an Insecure Direct Object Reference (IDOR)
 * where a logged-in user could read another user's data by changing the URL.
 * Must be used after `authenticate`.
 */
export const authorizeOwner = (req: AuthRequest, res: Response, next: NextFunction) => {
  const paramUserId = req.params.user_id;
  if (!req.user?.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (paramUserId && paramUserId !== req.user.userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
};
