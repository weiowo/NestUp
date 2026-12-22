import { Request, Response, NextFunction } from 'express'
import multer from 'multer'
import { UploadRejectedError } from './upload'

/** Last-resort handler: turns upload errors into 400s and hides internals. */
export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  if (err instanceof multer.MulterError || err instanceof UploadRejectedError) {
    res.status(400).json({ message: `Upload rejected: ${err.message}` })
    return
  }
  if (err instanceof Error && err.message.startsWith('CORS:')) {
    res.status(403).json({ message: 'Origin not allowed' })
    return
  }
  console.error('Unhandled error:', err)
  res.status(500).json({ message: 'Internal server error.' })
}
