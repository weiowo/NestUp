import { CorsOptions } from 'cors'

const DEV_DEFAULT_ORIGINS = ['http://localhost:3000']

/**
 * Parses CORS_ORIGINS (comma-separated, e.g.
 * "https://main.xxxx.amplifyapp.com,https://nestup.example.com").
 * When unset, only the local Next.js dev server is allowed.
 */
export const parseAllowedOrigins = (
  raw = process.env.CORS_ORIGINS
): string[] => {
  const list = (raw ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean)
  return list.length > 0 ? list : DEV_DEFAULT_ORIGINS
}

export const buildCorsOptions = (allowed: string[]): CorsOptions => ({
  origin: (origin, cb) => {
    // Requests without an Origin header (curl, server-to-server, same-origin
    // navigation) are not subject to CORS.
    if (!origin || allowed.includes(origin)) {
      cb(null, true)
    } else {
      cb(new Error(`CORS: origin ${origin} not allowed`))
    }
  },
})
