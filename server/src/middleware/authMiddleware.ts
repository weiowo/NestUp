import { Request, Response, NextFunction, RequestHandler } from 'express'
import { CognitoJwtVerifier } from 'aws-jwt-verify'

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string
        role: string
      }
    }
  }
}

/**
 * Claims we rely on from a verified Cognito ID token.
 */
export interface VerifiedClaims {
  sub: string
  'custom:role'?: unknown
  [key: string]: unknown
}

/**
 * Anything that can verify a raw JWT and return its claims, throwing if the
 * token is invalid. In production this is a CognitoJwtVerifier; tests can
 * inject a verifier with a locally cached JWKS.
 */
export interface TokenVerifier {
  verify(token: string): Promise<VerifiedClaims>
}

let defaultVerifier: TokenVerifier | undefined

/**
 * Lazily builds the Cognito verifier so env vars are read after dotenv has
 * loaded them (route modules import this file before dotenv.config() runs).
 *
 * The verifier checks, for every request:
 *  - the RS256 signature against the user pool's JWKS (fetched and cached)
 *  - `iss` matches the user pool
 *  - `exp` / `iat` (token is not expired)
 *  - `token_use` is "id" (the client sends the ID token, which carries custom:role)
 *  - `aud` matches our app client id
 */
const getDefaultVerifier = (): TokenVerifier => {
  if (defaultVerifier) return defaultVerifier

  const userPoolId = process.env.COGNITO_USER_POOL_ID
  const clientId = process.env.COGNITO_CLIENT_ID
  if (!userPoolId || !clientId) {
    throw new Error(
      'COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID must be set to verify tokens'
    )
  }

  const verifier = CognitoJwtVerifier.create({
    userPoolId,
    clientId,
    tokenUse: 'id',
  })
  defaultVerifier = {
    verify: async (token) => (await verifier.verify(token)) as VerifiedClaims,
  }
  return defaultVerifier
}

/** Test-only: make authMiddleware() use a stub verifier instead of Cognito. */
export const setDefaultVerifierForTesting = (
  verifier: TokenVerifier | undefined
): void => {
  defaultVerifier = verifier
}

export const createAuthMiddleware = (
  allowedRoles: string[],
  getVerifier: () => TokenVerifier = getDefaultVerifier
): RequestHandler => {
  const allowed = allowedRoles.map((role) => role.toLowerCase())

  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const [scheme, token] = req.headers.authorization?.split(' ') ?? []

    if (scheme !== 'Bearer' || !token) {
      res.status(401).json({ message: 'Unauthorized' })
      return
    }

    let verifier: TokenVerifier
    try {
      verifier = getVerifier()
    } catch (err) {
      console.error('Auth is misconfigured:', err)
      res.status(500).json({ message: 'Authentication is not configured' })
      return
    }

    let claims: VerifiedClaims
    try {
      claims = await verifier.verify(token)
    } catch (err) {
      // Bad signature, wrong issuer/audience/token_use, expired, malformed...
      console.warn(
        'Rejected token:',
        err instanceof Error ? err.message : String(err)
      )
      res.status(401).json({ message: 'Invalid or expired token' })
      return
    }

    const rawRole = claims['custom:role']
    const userRole = typeof rawRole === 'string' ? rawRole : ''

    if (!allowed.includes(userRole.toLowerCase())) {
      res.status(403).json({ message: 'Access Denied' })
      return
    }

    req.user = { id: claims.sub, role: userRole }
    next()
  }
}

export const authMiddleware = (allowedRoles: string[]): RequestHandler =>
  // Wrap so the verifier is resolved per request (lets tests inject one).
  createAuthMiddleware(allowedRoles, () => getDefaultVerifier())
