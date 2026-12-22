import express from 'express'
import {
  getProperties,
  getProperty,
  createProperty,
} from '../controllers/propertyControllers'
import { authMiddleware } from '../middleware/authMiddleware'
import { getPropertyLeases } from '../controllers/leaseControllers'
import { photoUpload, MAX_PHOTOS } from '../middleware/upload'

const router = express.Router()

router.get('/', getProperties)
router.get('/:id', getProperty)
// Leases include tenant contact details: only the property's manager may list them.
router.get('/:id/leases', authMiddleware(['manager']), getPropertyLeases)
router.post(
  '/',
  authMiddleware(['manager']),
  photoUpload.array('photos', MAX_PHOTOS),
  createProperty
)

export default router
