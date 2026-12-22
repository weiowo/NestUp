import { Request, Response } from 'express'
import { Prisma, PropertyType } from '@prisma/client'
import { wktToGeoJSON } from '@terraformer/wkt'
import { S3Client } from '@aws-sdk/client-s3'
import { Location } from '@prisma/client'
import { Upload } from '@aws-sdk/lib-storage'
import axios from 'axios'
import dotenv from 'dotenv'
import { getPrisma } from '../lib/prisma'
import { sendServerError } from '../lib/httpError'
import { currentUser } from '../lib/currentUser'
import { buildPhotoKey } from '../middleware/upload'
dotenv.config()

// On EC2, leave AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY unset so the SDK's
// default credential chain picks up the instance profile (IAM role). Explicit
// keys are only used when both are provided (e.g. local development).
const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
    ? {
        credentials: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        },
      }
    : {}),
})

export const getProperties = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const {
      favoriteIds,
      priceMin,
      priceMax,
      beds,
      baths,
      propertyType,
      squareFeetMin,
      squareFeetMax,
      amenities,
      availableFrom,
      latitude,
      longitude,
    } = req.query

    let whereConditions: Prisma.Sql[] = []

    if (favoriteIds) {
      const favoriteIdsArray = (favoriteIds as string).split(',').map(Number)
      whereConditions.push(
        Prisma.sql`p.id IN (${Prisma.join(favoriteIdsArray)})`
      )
    }

    if (priceMin) {
      whereConditions.push(Prisma.sql`p."pricePerMonth" >= ${Number(priceMin)}`)
    }

    if (priceMax) {
      whereConditions.push(Prisma.sql`p."pricePerMonth" <= ${Number(priceMax)}`)
    }

    if (beds && beds !== 'any') {
      whereConditions.push(Prisma.sql`p.beds >= ${Number(beds)}`)
    }

    if (baths && baths !== 'any') {
      whereConditions.push(Prisma.sql`p.baths >= ${Number(baths)}`)
    }

    if (squareFeetMin) {
      whereConditions.push(
        Prisma.sql`p."squareFeet" >= ${Number(squareFeetMin)}`
      )
    }

    if (squareFeetMax) {
      whereConditions.push(
        Prisma.sql`p."squareFeet" <= ${Number(squareFeetMax)}`
      )
    }

    if (propertyType && propertyType !== 'any') {
      whereConditions.push(
        Prisma.sql`p."propertyType" = ${propertyType}::"PropertyType"`
      )
    }

    if (amenities && amenities !== 'any') {
      const amenitiesArray = (amenities as string).split(',')
      whereConditions.push(Prisma.sql`p.amenities @> ${amenitiesArray}`)
    }

    if (availableFrom && availableFrom !== 'any') {
      const availableFromDate =
        typeof availableFrom === 'string' ? availableFrom : null
      if (availableFromDate) {
        const date = new Date(availableFromDate)
        if (!isNaN(date.getTime())) {
          whereConditions.push(
            Prisma.sql`EXISTS (
              SELECT 1 FROM "Lease" l 
              WHERE l."propertyId" = p.id 
              AND l."startDate" <= ${date.toISOString()}
            )`
          )
        }
      }
    }

    if (latitude && longitude) {
      const lat = parseFloat(latitude as string)
      const lng = parseFloat(longitude as string)
      const radiusInKilometers = 1000
      const degrees = radiusInKilometers / 111 // Converts kilometers to degrees

      whereConditions.push(
        Prisma.sql`ST_DWithin(
          l.coordinates::geometry,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326),
          ${degrees}
        )`
      )
    }

    const completeQuery = Prisma.sql`
      SELECT 
        p.*,
        json_build_object(
          'id', l.id,
          'address', l.address,
          'city', l.city,
          'state', l.state,
          'country', l.country,
          'postalCode', l."postalCode",
          'coordinates', json_build_object(
            'longitude', ST_X(l."coordinates"::geometry),
            'latitude', ST_Y(l."coordinates"::geometry)
          )
        ) as location
      FROM "Property" p
      JOIN "Location" l ON p."locationId" = l.id
      ${
        whereConditions.length > 0
          ? Prisma.sql`WHERE ${Prisma.join(whereConditions, ' AND ')}`
          : Prisma.empty
      }
    `

    const properties = await prisma.$queryRaw(completeQuery)

    res.json(properties)
  } catch (error) {
    sendServerError(res, 'Error retrieving properties', error)
  }
}

export const getProperty = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const { id } = req.params
    const property = await prisma.property.findUnique({
      where: { id: Number(id) },
      include: {
        location: true,
      },
    })

    if (property) {
      const coordinates: { coordinates: string }[] =
        await prisma.$queryRaw`SELECT ST_asText(coordinates) as coordinates from "Location" where id = ${property.location.id}`

      const geoJSON: any = wktToGeoJSON(coordinates[0]?.coordinates || '')
      const longitude = geoJSON.coordinates[0]
      const latitude = geoJSON.coordinates[1]

      const managerInfo = await prisma.manager.findUnique({
        where: { cognitoId: property.managerCognitoId }, // Matching the managerCognitoId from property
        select: { phoneNumber: true, name: true }, // Only select the phoneNumber
      })

      const propertyWithCoordinates = {
        ...property,
        location: {
          ...property.location,
          coordinates: {
            longitude,
            latitude,
          },
        },
        managerPhoneNumber: managerInfo?.phoneNumber || '',
        managerName: managerInfo?.name,
      }
      res.json(propertyWithCoordinates)
    } else {
      res.status(404).json({ message: 'Property not found' })
    }
  } catch (err) {
    sendServerError(res, 'Error retrieving property', err)
  }
}

export const createProperty = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const prisma = getPrisma()
    const files = (req.files as Express.Multer.File[] | undefined) ?? []
    // The owner is always the authenticated manager, never a body field.
    const managerCognitoId = currentUser(req).id
    const body = req.body ?? {}
    const { address, city, state, country, postalCode } = body
    const fields = parsePropertyFields(body)
    if ('error' in fields) {
      res.status(400).json({ message: fields.error })
      return
    }
    const photoUrls = await Promise.all(
      files.map(async (file) => {
        const uploadParams = {
          Bucket: process.env.S3_BUCKET_NAME!,
          Key: buildPhotoKey(file.mimetype),
          Body: file.buffer,
          ContentType: file.mimetype,
        }

        const uploadResult = await new Upload({
          client: s3Client,
          params: uploadParams,
        }).done()

        return uploadResult.Location
      })
    ).then((urls) => urls.filter((u): u is string => typeof u === 'string'))
    const geocodingUrl = `https://nominatim.openstreetmap.org/search?${new URLSearchParams(
      {
        street: address,
        city,
        country,
        postalcode: postalCode,
        format: 'json',
        limit: '1',
      }
    ).toString()}`
    const geocodingResponse = await axios.get(geocodingUrl, {
      headers: {
        'User-Agent': 'RealEstateApp (justsomedummyemail@gmail.com',
      },
    })
    const [longitude, latitude] =
      geocodingResponse.data[0]?.lon && geocodingResponse.data[0]?.lat
        ? [
            parseFloat(geocodingResponse.data[0]?.lon),
            parseFloat(geocodingResponse.data[0]?.lat),
          ]
        : [0, 0]

    // create location
    const [location] = await prisma.$queryRaw<Location[]>`
      INSERT INTO "Location" (address, city, state, country, "postalCode", coordinates)
      VALUES (${address}, ${city}, ${state}, ${country}, ${postalCode}, ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326))
      RETURNING id, address, city, state, country, "postalCode", ST_AsText(coordinates) as coordinates;
    `

    // create property
    const newProperty = await prisma.property.create({
      data: {
        ...fields.data,
        photoUrls,
        locationId: location.id,
        managerCognitoId,
      },
      include: {
        location: true,
        manager: true,
      },
    })

    res.status(201).json(newProperty)
  } catch (err) {
    sendServerError(res, 'Error creating property', err)
  }
}

const PROPERTY_TYPES = Object.values(PropertyType) as string[]

const splitList = (v: unknown): string[] =>
  typeof v === 'string'
    ? v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    : Array.isArray(v)
      ? v.map(String)
      : []

const toNumber = (v: unknown, integer = false): number | null => {
  const n = integer ? parseInt(String(v), 10) : parseFloat(String(v))
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Whitelists the property fields a manager may set. Anything else in the body
 * (id, managerCognitoId, averageRating, numberOfReviews, postedDate,
 * photoUrls, locationId, ...) is ignored, preventing mass assignment.
 */
export const parsePropertyFields = (
  body: Record<string, unknown>
):
  | {
      data: Omit<
        Prisma.PropertyUncheckedCreateInput,
        'photoUrls' | 'locationId' | 'managerCognitoId'
      >
    }
  | { error: string } => {
  const { name, description, propertyType } = body
  if (typeof name !== 'string' || !name.trim())
    return { error: 'name is required' }
  if (typeof description !== 'string')
    return { error: 'description is required' }
  if (
    typeof propertyType !== 'string' ||
    !PROPERTY_TYPES.includes(propertyType)
  )
    return { error: 'invalid propertyType' }

  const numbers = {
    pricePerMonth: toNumber(body.pricePerMonth),
    securityDeposit: toNumber(body.securityDeposit),
    applicationFee: toNumber(body.applicationFee),
    beds: toNumber(body.beds, true),
    baths: toNumber(body.baths),
    squareFeet: toNumber(body.squareFeet, true),
  }
  for (const [key, value] of Object.entries(numbers)) {
    if (value === null) return { error: `invalid ${key}` }
  }

  return {
    data: {
      name: name.trim(),
      description,
      propertyType: propertyType as PropertyType,
      amenities: splitList(body.amenities),
      highlights: splitList(body.highlights),
      isPetsAllowed:
        body.isPetsAllowed === 'true' || body.isPetsAllowed === true,
      isParkingIncluded:
        body.isParkingIncluded === 'true' || body.isParkingIncluded === true,
      pricePerMonth: numbers.pricePerMonth!,
      securityDeposit: numbers.securityDeposit!,
      applicationFee: numbers.applicationFee!,
      beds: numbers.beds!,
      baths: numbers.baths!,
      squareFeet: numbers.squareFeet!,
    },
  }
}
