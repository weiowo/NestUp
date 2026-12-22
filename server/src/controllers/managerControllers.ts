import { Request, Response } from 'express'
import { getPrisma } from '../lib/prisma'
import { sendServerError } from '../lib/httpError'
import { currentUser } from '../lib/currentUser'
import { wktToGeoJSON } from '@terraformer/wkt'

export const getManager = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const { cognitoId } = req.params
    const manager = await prisma.manager.findUnique({
      where: { cognitoId },
    })

    if (manager) {
      res.json(manager)
    } else {
      res.status(404).json({ message: 'Manager not found' })
    }
  } catch (error) {
    sendServerError(res, 'Error retrieving manager', error)
  }
}

export const createManager = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    // The record is always created for the authenticated user.
    const cognitoId = currentUser(req).id
    const { name, email, phoneNumber } = req.body
    const manager = await prisma.manager.create({
      data: {
        cognitoId,
        name,
        email,
        phoneNumber,
      },
    })

    res.status(201).json(manager)
  } catch (error) {
    sendServerError(res, 'Error creating manager', error)
  }
}

export const updateManager = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const { cognitoId } = req.params
    const { name, email, phoneNumber } = req.body

    const updateManager = await prisma.manager.update({
      where: { cognitoId },
      data: {
        name,
        email,
        phoneNumber,
      },
    })

    res.json(updateManager)
  } catch (error) {
    sendServerError(res, 'Error updating manager', error)
  }
}

export const getManagerProperties = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const { cognitoId } = req.params
    const properties = await prisma.property.findMany({
      where: { managerCognitoId: cognitoId },
      include: {
        location: true,
      },
    })

    const propertiesWithFormattedLocation = await Promise.all(
      properties.map(async (property) => {
        const coordinates: { coordinates: string }[] =
          await prisma.$queryRaw`SELECT ST_asText(coordinates) as coordinates from "Location" where id = ${property.location.id}`

        const geoJSON: any = wktToGeoJSON(coordinates[0]?.coordinates || '')
        const longitude = geoJSON.coordinates[0]
        const latitude = geoJSON.coordinates[1]

        return {
          ...property,
          location: {
            ...property.location,
            coordinates: {
              longitude,
              latitude,
            },
          },
        }
      })
    )

    res.json(propertiesWithFormattedLocation)
  } catch (err) {
    sendServerError(res, 'Error retrieving manager properties', err)
  }
}
