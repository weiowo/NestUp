import { PrismaClient } from '@prisma/client'

let client: PrismaClient | undefined

/**
 * Shared Prisma client. Created lazily so importing a controller does not
 * open a connection, and so tests can swap in a fake with setPrismaForTesting.
 */
export const getPrisma = (): PrismaClient => {
  if (!client) client = new PrismaClient()
  return client
}

/** Test-only: replace the Prisma client with a stub. */
export const setPrismaForTesting = (fake: unknown): void => {
  client = fake as PrismaClient
}
