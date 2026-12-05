import { Router } from 'express';
import { listBranches, createBranch } from '../controllers/branch.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
const router = Router();
router.use(authenticate);
router.get('/', authorize('SUPER_ADMIN', 'SCHOOL_ADMIN'), listBranches);
router.post('/', authorize('SUPER_ADMIN', 'SCHOOL_ADMIN'), createBranch);
export default router;
