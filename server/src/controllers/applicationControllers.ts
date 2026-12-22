import { Request, Response } from 'express'
import { ApplicationStatus } from '@prisma/client'
import { getPrisma } from '../lib/prisma'
import { sendServerError } from '../lib/httpError'
import { currentUser, parseId } from '../lib/currentUser'

const STATUSES = Object.values(ApplicationStatus) as string[]

export const listApplications = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    // Scope strictly to the caller. The userId/userType query params the client
    // sends are ignored: trusting them let anyone list everyone's applications.
    const prisma = getPrisma()
    const user = currentUser(req)
    const whereClause =
      user.role === 'manager'
        ? { property: { managerCognitoId: user.id } }
        : { tenantCognitoId: user.id }

    const applications = await prisma.application.findMany({
      where: whereClause,
      include: {
        property: {
          include: {
            location: true,
            manager: true,
          },
        },
        tenant: true,
      },
    })

    function calculateNextPaymentDate(startDate: Date): Date {
      const today = new Date()
      const nextPaymentDate = new Date(startDate)
      while (nextPaymentDate <= today) {
        nextPaymentDate.setMonth(nextPaymentDate.getMonth() + 1)
      }
      return nextPaymentDate
    }

    const formattedApplications = await Promise.all(
      applications.map(async (app) => {
        const lease = await prisma.lease.findFirst({
          where: {
            tenant: {
              cognitoId: app.tenantCognitoId,
            },
            propertyId: app.propertyId,
          },
          orderBy: { startDate: 'desc' },
        })

        return {
          ...app,
          property: {
            ...app.property,
            address: app.property.location.address,
          },
          manager: app.property.manager,
          lease: lease
            ? {
                ...lease,
                nextPaymentDate: calculateNextPaymentDate(lease.startDate),
              }
            : null,
        }
      })
    )

    res.json(formattedApplications)
  } catch (error) {
    sendServerError(res, 'Error retrieving applications', error)
  }
}

export const createApplication = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    // The applicant is always the authenticated tenant, and every new
    // application starts as Pending (a tenant must not self-approve).
    const tenantCognitoId = currentUser(req).id
    const status = ApplicationStatus.Pending
    const { applicationDate, name, email, phoneNumber, message } = req.body
    const propertyId = parseId(req.body.propertyId)
    if (propertyId === null) {
      res.status(400).json({ message: 'Invalid property id' })
      return
    }
    const appliedAt = applicationDate ? new Date(applicationDate) : new Date()
    if (isNaN(appliedAt.getTime())) {
      res.status(400).json({ message: 'Invalid application date' })
      return
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: { pricePerMonth: true, securityDeposit: true },
    })

    if (!property) {
      res.status(404).json({ message: 'Property not found' })
      return
    }

    const newApplication = await prisma.$transaction(async (prisma) => {
      // Create lease first
      const lease = await prisma.lease.create({
        data: {
          startDate: new Date(), // Today
          endDate: new Date(
            new Date().setFullYear(new Date().getFullYear() + 1)
          ), // 1 year from today
          rent: property.pricePerMonth,
          deposit: property.securityDeposit,
          property: {
            connect: { id: propertyId },
          },
          tenant: {
            connect: { cognitoId: tenantCognitoId },
          },
        },
      })

      // Then create application with lease connection
      const application = await prisma.application.create({
        data: {
          applicationDate: appliedAt,
          status,
          name,
          email,
          phoneNumber,
          message,
          property: {
            connect: { id: propertyId },
          },
          tenant: {
            connect: { cognitoId: tenantCognitoId },
          },
          lease: {
            connect: { id: lease.id },
          },
        },
        include: {
          property: true,
          tenant: true,
          lease: true,
        },
      })

      return application
    })

    res.status(201).json(newApplication)
  } catch (error) {
    sendServerError(res, 'Error creating application', error)
  }
}

export const updateApplicationStatus = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const user = currentUser(req)
    const id = parseId(req.params.id)
    const { status } = req.body
    if (id === null) {
      res.status(400).json({ message: 'Invalid application id' })
      return
    }
    if (typeof status !== 'string' || !STATUSES.includes(status)) {
      res.status(400).json({ message: 'Invalid status' })
      return
    }

    const application = await prisma.application.findUnique({
      where: { id },
      include: {
        property: true,
        tenant: true,
      },
    })

    // Only the manager who owns the property may decide on its applications.
    if (!application || application.property.managerCognitoId !== user.id) {
      res.status(404).json({ message: 'Application not found.' })
      return
    }

    if (status === 'Approved') {
      const newLease = await prisma.lease.create({
        data: {
          startDate: new Date(),
          endDate: new Date(
            new Date().setFullYear(new Date().getFullYear() + 1)
          ),
          rent: application.property.pricePerMonth,
          deposit: application.property.securityDeposit,
          propertyId: application.propertyId,
          tenantCognitoId: application.tenantCognitoId,
        },
      })

      // Update the property to connect the tenant
      await prisma.property.update({
        where: { id: application.propertyId },
        data: {
          tenants: {
            connect: { cognitoId: application.tenantCognitoId },
          },
        },
      })

      // Update the application with the new lease ID
      await prisma.application.update({
        where: { id },
        data: { status: status as ApplicationStatus, leaseId: newLease.id },
        include: {
          property: true,
          tenant: true,
          lease: true,
        },
      })
    } else {
      // Update the application status (for both "Denied" and other statuses)
      await prisma.application.update({
        where: { id },
        data: { status: status as ApplicationStatus },
      })
    }

    // Respond with the updated application details
    const updatedApplication = await prisma.application.findUnique({
      where: { id },
      include: {
        property: true,
        tenant: true,
        lease: true,
      },
    })

    res.json(updatedApplication)
  } catch (error) {
    sendServerError(res, 'Error updating application status', error)
  }
}
