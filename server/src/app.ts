import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import { authMiddleware } from './middleware/authMiddleware'
import { errorHandler } from './middleware/errorHandler'
import { buildCorsOptions, parseAllowedOrigins } from './lib/cors'
/* ROUTE IMPORT */
import tenantRoutes from './routes/tenantRoutes'
import managerRoutes from './routes/managerRoutes'
import propertyRoutes from './routes/propertyRoutes'
import leaseRoutes from './routes/leaseRoutes'
import applicationRoutes from './routes/applicationRoutes'

export const createApp = (
  options: { allowedOrigins?: string[]; logRequests?: boolean } = {}
) => {
  const app = express()
  app.use(helmet())
  app.use(helmet.crossOriginResourcePolicy({ policy: 'cross-origin' }))
  if (options.logRequests ?? true) app.use(morgan('common'))
  app.use(
    cors(buildCorsOptions(options.allowedOrigins ?? parseAllowedOrigins()))
  )
  app.use(express.json({ limit: '100kb' }))
  app.use(express.urlencoded({ extended: false, limit: '100kb' }))

  /* ROUTES */
  app.get('/', (req, res) => {
    res.send('This is home route')
  })

  app.use('/applications', applicationRoutes)
  app.use('/properties', propertyRoutes)
  app.use('/leases', leaseRoutes)
  app.use('/tenants', authMiddleware(['tenant']), tenantRoutes)
  app.use('/managers', authMiddleware(['manager']), managerRoutes)

  app.use(errorHandler)
  return app
}
