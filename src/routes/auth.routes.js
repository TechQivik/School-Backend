import { Router } from 'express';
import { superAdminLogin, schoolAdminLogin, me, logout } from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';
const router = Router();
router.post('/super-admin/login', superAdminLogin);
router.post('/school/login', schoolAdminLogin);
router.get('/me', authenticate, me);
router.post('/logout', authenticate, logout);
export default router;
