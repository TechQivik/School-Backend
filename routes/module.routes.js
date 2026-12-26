import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import * as M from '../controllers/module.controller.js';

const router = Router();
router.use(authenticate, authorize('SUPER_ADMIN'));
router.get('/', M.listModules);
router.post('/', M.createModule);
router.patch('/:id', M.updateModule);
router.put('/:id/screens', M.updateModuleScreens);
router.delete('/:id', M.deleteModule);
export default router;
