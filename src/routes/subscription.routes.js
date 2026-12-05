import { Router } from 'express';
import { listSubscriptions, assignSubscription } from '../controllers/subscription.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
const router = Router();
router.use(authenticate, authorize('SUPER_ADMIN'));
router.get('/', listSubscriptions);
router.post('/assign', assignSubscription);
export default router;
