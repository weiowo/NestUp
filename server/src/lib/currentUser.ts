import { Request } from 'express'

/** The authenticated caller. Only call after authMiddleware has run. */
export const currentUser = (req: Request): { id: string; role: string } => {
  if (!req.user) throw new Error('currentUser() called without authMiddleware')
  return { id: req.user.id, role: req.user.role.toLowerCase() }
}

/** Parses a positive integer route/body id; returns null if invalid. */
export const parseId = (value: unknown): number | null => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}
