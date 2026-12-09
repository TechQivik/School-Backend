import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import * as U from '../controllers/admin-users.controller.js';
import * as R from '../controllers/roles.controller.js';
import * as P from '../controllers/reports.controller.js';
import * as S from '../controllers/settings.controller.js';
import { checkModels } from '../ai/provider.js';

const router = Router();
router.use(authenticate, authorize('SUPER_ADMIN'));
router.get('/users', U.listAdminUsers);
router.post('/users', U.createAdminUser);
router.patch('/users/:id', U.updateAdminUser);
router.delete('/users/:id', U.deleteAdminUser);
router.get('/roles', R.listRoles);
router.put('/roles/:role/permissions', R.saveRolePermissions);
router.post('/roles/:role/reset', R.resetRolePermissions);
router.get('/dashboard', P.platformDashboard);
router.get('/reports/overview', P.platformOverview);
router.get('/settings', S.readPlatformSettings);
router.put('/settings', S.savePlatformSettings);
// AI health check: which Workers AI models answer on this account (see src/ai/provider.js)
router.get('/ai-check', async (_req, res, next) => { try { res.json({ success: true, data: await checkModels() }); } catch (e) { next(e); } });
export default router;
