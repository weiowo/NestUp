import express from 'express'
import {
  getManager,
  createManager,
  updateManager,
  getManagerProperties,
} from '../controllers/managerControllers'
import { requireSelf } from '../middleware/ownership'

// Mounted behind authMiddleware(['manager']) in app.ts. Every :cognitoId route
// is restricted to the caller's own id.
const router = express.Router()
const self = requireSelf('cognitoId')

router.get('/:cognitoId', self, getManager)
router.put('/:cognitoId', self, updateManager)
router.get('/:cognitoId/properties', self, getManagerProperties)
router.post('/', createManager)

export default router
