import { Router } from 'express';
import { listSubscriptions, assignSubscription, updateSubscription, cancelSubscription, reactivateSubscription, deleteSubscription } from '../controllers/subscription.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { listPlanPayments } from '../controllers/payments.controller.js';
const router = Router();
router.use(authenticate, authorize('SUPER_ADMIN'));
router.get('/', listSubscriptions);
router.get('/online-payments', listPlanPayments);   // plans paid online by schools (Razorpay)
router.post('/assign', assignSubscription);
router.patch('/:id', updateSubscription);
router.post('/:id/cancel', cancelSubscription);
router.post('/:id/reactivate', reactivateSubscription);
router.delete('/:id', deleteSubscription);
export default router;
