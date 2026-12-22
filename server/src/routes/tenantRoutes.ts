import express from 'express'
import {
  getTenant,
  createTenant,
  updateTenant,
  getCurrentResidences,
  addFavoriteProperty,
  removeFavoriteProperty,
} from '../controllers/tenantControllers'
import { requireSelf } from '../middleware/ownership'

// Mounted behind authMiddleware(['tenant']) in app.ts. Every :cognitoId route
// is restricted to the caller's own id.
const router = express.Router()
const self = requireSelf('cognitoId')

router.get('/:cognitoId', self, getTenant)
router.put('/:cognitoId', self, updateTenant)
router.post('/', createTenant)
router.get('/:cognitoId/current-residences', self, getCurrentResidences)
router.post('/:cognitoId/favorites/:propertyId', self, addFavoriteProperty)
router.delete('/:cognitoId/favorites/:propertyId', self, removeFavoriteProperty)

export default router
