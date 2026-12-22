import multer from 'multer'
import { randomUUID } from 'crypto'

export class UploadRejectedError extends Error {}

/** Allowed image types and the file extension we store them under. */
export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024 // 5 MB per photo
export const MAX_PHOTOS = 10

export const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES[file.mimetype]) {
      cb(null, true)
    } else {
      cb(new UploadRejectedError(`unsupported file type ${file.mimetype}`))
    }
  },
})

/**
 * Builds an S3 object key that never contains user-supplied text (the
 * original filename could contain `../`, control characters, or be used to
 * overwrite another object).
 */
export const buildPhotoKey = (mimetype: string): string =>
  `properties/${randomUUID()}${ALLOWED_IMAGE_TYPES[mimetype] ?? ''}`
