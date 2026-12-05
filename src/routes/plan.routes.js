import { Router } from 'express';
import { listPlans, createPlan, updatePlan } from '../controllers/plan.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
const router = Router();
router.use(authenticate);
router.get('/', authorize('SUPER_ADMIN'), listPlans);
router.post('/', authorize('SUPER_ADMIN'), createPlan);
router.patch('/:id', authorize('SUPER_ADMIN'), updatePlan);
export default router;
