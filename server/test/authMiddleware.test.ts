/**
 * Tests for authMiddleware.
 *
 * These use the REAL CognitoJwtVerifier from aws-jwt-verify. Instead of
 * fetching the user pool's JWKS over the network, we generate an RSA key pair
 * locally and pre-load its public key into the verifier's JWKS cache. That way
 * the full verification path (signature, issuer, audience, token_use, expiry)
 * is exercised without needing a live Cognito pool.
 *
 * Run with: npm test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, KeyObject } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { CognitoJwtVerifier } from 'aws-jwt-verify'
import type { Request, Response, NextFunction } from 'express'
import {
  createAuthMiddleware,
  TokenVerifier,
  VerifiedClaims,
} from '../src/middleware/authMiddleware'

const REGION = 'us-east-1'
const USER_POOL_ID = `${REGION}_TestPool1`
const CLIENT_ID = 'test-client-id'
const ISSUER = `https://cognito-idp.${REGION}.amazonaws.com/${USER_POOL_ID}`
const KID = 'test-key-1'

const makeKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const trustedKey = makeKey()
const attackerKey = makeKey()

const cognitoVerifier = CognitoJwtVerifier.create({
  userPoolId: USER_POOL_ID,
  clientId: CLIENT_ID,
  tokenUse: 'id',
})
cognitoVerifier.cacheJwks({
  keys: [
    {
      ...(trustedKey.publicKey.export({ format: 'jwk' }) as object),
      kid: KID,
      alg: 'RS256',
      use: 'sig',
    } as never,
  ],
})
const verifier: TokenVerifier = {
  verify: async (token) =>
    (await cognitoVerifier.verify(token)) as VerifiedClaims,
}

const signIdToken = (
  claims: Record<string, unknown> = {},
  key: KeyObject = trustedKey.privateKey,
  options: jwt.SignOptions = {}
) =>
  jwt.sign(
    {
      sub: 'user-123',
      token_use: 'id',
      'custom:role': 'manager',
      ...claims,
    },
    key,
    {
      algorithm: 'RS256',
      keyid: KID,
      issuer: ISSUER,
      audience: CLIENT_ID,
      expiresIn: '1h',
      ...options,
    }
  )

const b64url = (obj: object) =>
  Buffer.from(JSON.stringify(obj)).toString('base64url')

/** Runs the middleware against a fake request and records the outcome. */
const run = async (
  allowedRoles: string[],
  authorization?: string,
  getVerifier: () => TokenVerifier = () => verifier
) => {
  const req = { headers: { authorization } } as unknown as Request
  const result: { status?: number; body?: unknown; nextCalled: boolean } = {
    nextCalled: false,
  }
  const res = {
    status(code: number) {
      result.status = code
      return this
    },
    json(body: unknown) {
      result.body = body
      return this
    },
  } as unknown as Response
  const next: NextFunction = () => {
    result.nextCalled = true
  }

  await createAuthMiddleware(allowedRoles, getVerifier)(req, res, next)
  return { ...result, req }
}

test('valid signed ID token with allowed role passes and sets req.user', async () => {
  const r = await run(['manager'], `Bearer ${signIdToken()}`)
  assert.equal(r.nextCalled, true)
  assert.equal(r.status, undefined)
  assert.deepEqual(r.req.user, { id: 'user-123', role: 'manager' })
})

test('role check is case-insensitive', async () => {
  const r = await run(
    ['tenant'],
    `Bearer ${signIdToken({ 'custom:role': 'Tenant' })}`
  )
  assert.equal(r.nextCalled, true)
})

test('valid token with wrong role is rejected with 403', async () => {
  const r = await run(
    ['manager'],
    `Bearer ${signIdToken({ 'custom:role': 'tenant' })}`
  )
  assert.equal(r.status, 403)
  assert.equal(r.nextCalled, false)
})

test('missing Authorization header is rejected with 401', async () => {
  const r = await run(['manager'])
  assert.equal(r.status, 401)
  assert.equal(r.nextCalled, false)
})

test('forged unsigned token (alg: none) is rejected with 401', async () => {
  const forged = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    sub: 'attacker',
    'custom:role': 'manager',
    token_use: 'id',
    iss: ISSUER,
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.`
  const r = await run(['manager'], `Bearer ${forged}`)
  assert.equal(r.status, 401)
  assert.equal(r.nextCalled, false)
  assert.equal(r.req.user, undefined)
})

test('token signed with an attacker key is rejected with 401', async () => {
  const r = await run(
    ['manager'],
    `Bearer ${signIdToken({}, attackerKey.privateKey)}`
  )
  assert.equal(r.status, 401)
  assert.equal(r.nextCalled, false)
})

test('tampered payload (role escalated after signing) is rejected with 401', async () => {
  const [header, , signature] = signIdToken({ 'custom:role': 'tenant' }).split(
    '.'
  )
  const escalated = b64url({
    sub: 'user-123',
    token_use: 'id',
    'custom:role': 'manager',
    iss: ISSUER,
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })
  const r = await run(['manager'], `Bearer ${header}.${escalated}.${signature}`)
  assert.equal(r.status, 401)
})

test('expired token is rejected with 401', async () => {
  const expired = signIdToken({}, trustedKey.privateKey, { expiresIn: -60 })
  const r = await run(['manager'], `Bearer ${expired}`)
  assert.equal(r.status, 401)
})

test('token from another user pool (wrong issuer) is rejected with 401', async () => {
  const r = await run(
    ['manager'],
    `Bearer ${signIdToken({}, trustedKey.privateKey, {
      issuer: `https://cognito-idp.${REGION}.amazonaws.com/${REGION}_Other`,
    })}`
  )
  assert.equal(r.status, 401)
})

test('token for another app client (wrong audience) is rejected with 401', async () => {
  const r = await run(
    ['manager'],
    `Bearer ${signIdToken({}, trustedKey.privateKey, {
      audience: 'some-other-client',
    })}`
  )
  assert.equal(r.status, 401)
})

test('access token (token_use: access) is rejected with 401', async () => {
  const r = await run(
    ['manager'],
    `Bearer ${signIdToken({ token_use: 'access' })}`
  )
  assert.equal(r.status, 401)
})

test('garbage token is rejected with 401, not a crash', async () => {
  const r = await run(['manager'], 'Bearer not-a-jwt')
  assert.equal(r.status, 401)
})

test('missing Cognito config returns 500 instead of crashing', async () => {
  const r = await run(['manager'], `Bearer ${signIdToken()}`, () => {
    throw new Error('COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID must be set')
  })
  assert.equal(r.status, 500)
  assert.equal(r.nextCalled, false)
})
