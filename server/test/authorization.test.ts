/**
 * Route-level authorization tests. Boots the real Express app on an ephemeral
 * port with a stub token verifier and a stub Prisma client, so ownership
 * checks are exercised end to end without Cognito or a database.
 *
 * Run with: npm test
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../src/app'
import { setDefaultVerifierForTesting } from '../src/middleware/authMiddleware'
import { setPrismaForTesting } from '../src/lib/prisma'
import { parsePropertyFields } from '../src/controllers/propertyControllers'
import { buildPhotoKey } from '../src/middleware/upload'

// Tokens look like "tenant:A" / "manager:M1"; the stub verifier trusts them.
setDefaultVerifierForTesting({
  verify: async (token) => {
    const [role, sub] = token.split(':')
    if (!role || !sub) throw new Error('bad token')
    return { sub, 'custom:role': role }
  },
})

const ALLOWED_ORIGIN = 'https://app.example.com'
let server: Server
let base: string
let calls: Record<string, unknown[]>
let db: Record<string, any>

const record = (name: string, result: unknown) => async (args: unknown) => {
  ;(calls[name] ??= []).push(args)
  return typeof result === 'function' ? (result as any)(args) : result
}

beforeEach(() => {
  calls = {}
  db = {
    tenant: {
      findUnique: record('tenant.findUnique', {
        cognitoId: 'A',
        favorites: [],
      }),
      create: record('tenant.create', (a: any) => a.data),
      update: record('tenant.update', (a: any) => ({
        ...a.data,
        cognitoId: a.where.cognitoId,
      })),
    },
    manager: {
      findUnique: record('manager.findUnique', { cognitoId: 'M1' }),
      create: record('manager.create', (a: any) => a.data),
      update: record('manager.update', (a: any) => a.data),
    },
    property: {
      findUnique: record('property.findUnique', {
        id: 1,
        managerCognitoId: 'M1',
        pricePerMonth: 1000,
        securityDeposit: 500,
      }),
      findMany: record('property.findMany', []),
      update: record('property.update', {}),
    },
    lease: {
      findMany: record('lease.findMany', []),
      findFirst: record('lease.findFirst', null),
      findUnique: record('lease.findUnique', {
        tenantCognitoId: 'A',
        property: { managerCognitoId: 'M1' },
      }),
      create: record('lease.create', { id: 9, startDate: new Date() }),
    },
    payment: { findMany: record('payment.findMany', [{ id: 1 }]) },
    application: {
      findMany: record('application.findMany', []),
      findUnique: record('application.findUnique', {
        id: 1,
        propertyId: 1,
        tenantCognitoId: 'A',
        property: {
          managerCognitoId: 'M1',
          pricePerMonth: 1,
          securityDeposit: 1,
        },
      }),
      create: record('application.create', (a: any) => a.data),
      update: record('application.update', {}),
    },
    $transaction: async (fn: any) => fn(db),
    $queryRaw: async () => [],
  }
  setPrismaForTesting(db)
})

before(async () => {
  const app = createApp({
    allowedOrigins: [ALLOWED_ORIGIN],
    logRequests: false,
  })
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => {
  setDefaultVerifierForTesting(undefined)
  server.close()
})

const call = (
  method: string,
  path: string,
  token?: string,
  body?: unknown,
  headers: Record<string, string> = {}
) =>
  fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

// --- IDOR on /tenants and /managers -----------------------------------------

test('tenant cannot read, update, or change favorites of another tenant', async () => {
  for (const [method, path] of [
    ['GET', '/tenants/B'],
    ['PUT', '/tenants/B'],
    ['GET', '/tenants/B/current-residences'],
    ['POST', '/tenants/B/favorites/1'],
    ['DELETE', '/tenants/B/favorites/1'],
  ]) {
    const res = await call(
      method,
      path,
      'tenant:A',
      method === 'PUT' ? {} : undefined
    )
    assert.equal(res.status, 403, `${method} ${path}`)
  }
  assert.equal(calls['tenant.findUnique'], undefined)
  assert.equal(calls['tenant.update'], undefined)
})

test('tenant can read their own record', async () => {
  const res = await call('GET', '/tenants/A', 'tenant:A')
  assert.equal(res.status, 200)
})

test('manager cannot read or update another manager or their properties', async () => {
  for (const [method, path] of [
    ['GET', '/managers/M2'],
    ['PUT', '/managers/M2'],
    ['GET', '/managers/M2/properties'],
  ]) {
    const res = await call(
      method,
      path,
      'manager:M1',
      method === 'PUT' ? {} : undefined
    )
    assert.equal(res.status, 403, `${method} ${path}`)
  }
})

test('POST /tenants and /managers use the token identity, not body.cognitoId', async () => {
  let res = await call('POST', '/tenants', 'tenant:A', {
    cognitoId: 'victim',
    name: 'x',
    email: 'e',
    phoneNumber: '',
  })
  assert.equal(res.status, 201)
  assert.equal((await res.json()).cognitoId, 'A')
  res = await call('POST', '/managers', 'manager:M1', {
    cognitoId: 'victim',
    name: 'x',
    email: 'e',
    phoneNumber: '',
  })
  assert.equal(res.status, 201)
  assert.equal((await res.json()).cognitoId, 'M1')
})

// --- Leases -----------------------------------------------------------------

test('GET /properties/:id/leases requires authentication', async () => {
  const res = await call('GET', '/properties/1/leases')
  assert.equal(res.status, 401)
  assert.equal(calls['lease.findMany'], undefined)
})

test('GET /properties/:id/leases rejects tenants and non-owning managers', async () => {
  assert.equal(
    (await call('GET', '/properties/1/leases', 'tenant:A')).status,
    403
  )
  assert.equal(
    (await call('GET', '/properties/1/leases', 'manager:M2')).status,
    404
  )
  assert.equal(calls['lease.findMany'], undefined)
  assert.equal(
    (await call('GET', '/properties/1/leases', 'manager:M1')).status,
    200
  )
})

test('GET /leases is scoped to the caller', async () => {
  await call('GET', '/leases', 'tenant:A')
  await call('GET', '/leases', 'manager:M1')
  const [t, m] = calls['lease.findMany'] as any[]
  assert.deepEqual(t.where, { tenantCognitoId: 'A' })
  assert.deepEqual(m.where, { property: { managerCognitoId: 'M1' } })
})

test('lease payments are visible only to the lease tenant and property manager', async () => {
  assert.equal(
    (await call('GET', '/leases/5/payments', 'tenant:B')).status,
    404
  )
  assert.equal(
    (await call('GET', '/leases/5/payments', 'manager:M2')).status,
    404
  )
  assert.equal(calls['payment.findMany'], undefined)
  assert.equal(
    (await call('GET', '/leases/5/payments', 'tenant:A')).status,
    200
  )
  assert.equal(
    (await call('GET', '/leases/5/payments', 'manager:M1')).status,
    200
  )
})

// --- Applications -----------------------------------------------------------

test('GET /applications ignores userId/userType and scopes to the caller', async () => {
  await call('GET', '/applications?userId=B&userType=tenant', 'tenant:A')
  await call('GET', '/applications', 'manager:M1')
  const [t, m] = calls['application.findMany'] as any[]
  assert.deepEqual(t.where, { tenantCognitoId: 'A' })
  assert.deepEqual(m.where, { property: { managerCognitoId: 'M1' } })
})

test('POST /applications uses token tenant and forces Pending status', async () => {
  const res = await call('POST', '/applications', 'tenant:A', {
    propertyId: 1,
    tenantCognitoId: 'victim',
    status: 'Approved',
    applicationDate: new Date().toISOString(),
    name: 'n',
    email: 'e',
    phoneNumber: 'p',
  })
  assert.equal(res.status, 201)
  const [created] = calls['application.create'] as any[]
  assert.equal(created.data.status, 'Pending')
  assert.deepEqual(created.data.tenant, { connect: { cognitoId: 'A' } })
})

test('only the owning manager can change an application status', async () => {
  let res = await call('PUT', '/applications/1/status', 'manager:M2', {
    status: 'Approved',
  })
  assert.equal(res.status, 404)
  assert.equal(calls['application.update'], undefined)
  res = await call('PUT', '/applications/1/status', 'manager:M1', {
    status: 'Bogus',
  })
  assert.equal(res.status, 400)
  res = await call('PUT', '/applications/1/status', 'manager:M1', {
    status: 'Denied',
  })
  assert.equal(res.status, 200)
})

// --- Properties / uploads ---------------------------------------------------

test('property fields are whitelisted (no mass assignment)', () => {
  const r = parsePropertyFields({
    name: 'Home',
    description: 'd',
    propertyType: 'Apartment',
    pricePerMonth: '1000',
    securityDeposit: '500',
    applicationFee: '50',
    beds: '2',
    baths: '1.5',
    squareFeet: '800',
    amenities: 'WiFi,Pool',
    managerCognitoId: 'victim',
    averageRating: '5',
    numberOfReviews: '9999',
    id: '42',
  })
  assert.ok('data' in r)
  const data = r.data as Record<string, unknown>
  for (const k of [
    'managerCognitoId',
    'averageRating',
    'numberOfReviews',
    'id',
  ]) {
    assert.equal(k in data, false, k)
  }
  assert.deepEqual(data.amenities, ['WiFi', 'Pool'])
  assert.ok(
    'error' in
      parsePropertyFields({
        name: 'x',
        description: 'd',
        propertyType: 'Castle',
      })
  )
})

test('S3 photo keys never contain the uploaded filename', () => {
  const key = buildPhotoKey('image/png')
  assert.match(key, /^properties\/[0-9a-f-]{36}\.png$/)
})

test('non-image uploads are rejected with 400', async () => {
  const form = new FormData()
  form.append('name', 'x')
  form.append(
    'photos',
    new Blob(['hello'], { type: 'text/html' }),
    '../../evil.html'
  )
  const res = await fetch(`${base}/properties`, {
    method: 'POST',
    headers: { authorization: 'Bearer manager:M1' },
    body: form,
  })
  assert.equal(res.status, 400)
})

// --- CORS and error hygiene -------------------------------------------------

test('CORS only allows configured origins', async () => {
  let res = await call('GET', '/', undefined, undefined, {
    origin: ALLOWED_ORIGIN,
  })
  assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN)
  res = await call('GET', '/', undefined, undefined, {
    origin: 'https://evil.example',
  })
  assert.equal(res.status, 403)
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

test('500 responses do not leak internal error messages', async () => {
  db.tenant.findUnique = async () => {
    throw new Error('relation "Tenant" secret-internal-detail')
  }
  const origError = console.error
  console.error = () => {}
  try {
    const res = await call('GET', '/tenants/A', 'tenant:A')
    assert.equal(res.status, 500)
    assert.doesNotMatch(await res.text(), /secret-internal-detail/)
  } finally {
    console.error = origError
  }
})
