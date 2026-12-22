import { Request, Response, NextFunction, RequestHandler } from 'express'

/**
 * Requires that the route parameter (default `:cognitoId`) is the caller's
 * own Cognito id. Must run after authMiddleware, which sets req.user.
 * Stops one tenant/manager from reading or changing another user's records.
 */
export const requireSelf =
  (param = 'cognitoId'): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || req.params[param] !== req.user.id) {
      res.status(403).json({ message: 'Access Denied' })
      return
    }
    next()
  }
