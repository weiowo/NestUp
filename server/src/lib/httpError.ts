import { Response } from 'express'

/**
 * Logs the real error server-side and sends the client a generic message, so
 * Prisma / AWS internals (table names, constraint names, stack details) are
 * never leaked in API responses.
 */
export const sendServerError = (
  res: Response,
  context: string,
  error: unknown
): void => {
  console.error(`${context}:`, error)
  res.status(500).json({ message: `${context}.` })
}
