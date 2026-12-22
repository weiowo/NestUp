import { Request, Response } from 'express'
import { getPrisma } from '../lib/prisma'
import { sendServerError } from '../lib/httpError'
import { currentUser, parseId } from '../lib/currentUser'

/** GET /leases — the caller's own leases (tenant) or leases on their properties (manager). */
export const getLeases = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = currentUser(req)
    const where =
      user.role === 'manager'
        ? { property: { managerCognitoId: user.id } }
        : { tenantCognitoId: user.id }
    const leases = await getPrisma().lease.findMany({
      where,
      include: {
        tenant: true,
        property: true,
      },
    })
    res.json(leases)
  } catch (error) {
    sendServerError(res, 'Error retrieving leases', error)
  }
}

/** GET /properties/:id/leases — manager only, and only for their own property. */
export const getPropertyLeases = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const user = currentUser(req)
    const propertyId = parseId(req.params.id)
    if (propertyId === null) {
      res.status(400).json({ message: 'Invalid property id' })
      return
    }
    const prisma = getPrisma()
    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: { managerCognitoId: true },
    })
    if (!property || property.managerCognitoId !== user.id) {
      // 404 rather than 403 so callers cannot probe which ids exist.
      res.status(404).json({ message: 'Property not found' })
      return
    }
    const leases = await prisma.lease.findMany({
      where: { propertyId },
      include: {
        tenant: true,
        property: true,
      },
    })
    res.json(leases)
  } catch (error) {
    sendServerError(res, 'Error retrieving leases', error)
  }
}

/** GET /leases/:id/payments — only the lease's tenant or the property's manager. */
export const getLeasePayments = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const user = currentUser(req)
    const leaseId = parseId(req.params.id)
    if (leaseId === null) {
      res.status(400).json({ message: 'Invalid lease id' })
      return
    }
    const prisma = getPrisma()
    const lease = await prisma.lease.findUnique({
      where: { id: leaseId },
      select: {
        tenantCognitoId: true,
        property: { select: { managerCognitoId: true } },
      },
    })
    const allowed =
      lease &&
      (user.role === 'manager'
        ? lease.property.managerCognitoId === user.id
        : lease.tenantCognitoId === user.id)
    if (!allowed) {
      res.status(404).json({ message: 'Lease not found' })
      return
    }
    const payments = await prisma.payment.findMany({
      where: { leaseId },
    })
    res.json(payments)
  } catch (error) {
    sendServerError(res, 'Error retrieving lease payments', error)
  }
}
