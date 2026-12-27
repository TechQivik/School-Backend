import { Router } from 'express';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { getPlatformSettings } from '../controllers/settings.controller.js';
import * as PAY from '../controllers/payments.controller.js';

// /api/v1/billing – the School Admin renews the school's plan. Works even when the plan has expired
// (every other school screen is closed then), but not for suspended / pending schools.
export const billingRouter = Router();
billingRouter.use(authenticate, authorize('SCHOOL_ADMIN'), asyncHandler(async (req, _res, next) => {
  const ps = await getPlatformSettings();
  if (ps.maintenanceMode) throw new HttpError(503, ps.maintenanceMessage || 'The platform is under maintenance.');
  const school = await School.findById(req.user.schoolId).select('status').lean();
  if (!school || school.status !== 'ACTIVE') throw new HttpError(403, 'School account is not active.');
  next();
}));
billingRouter.get('/', PAY.billingSummary);
billingRouter.post('/order', PAY.createPlanOrder);
billingRouter.post('/verify', PAY.verifyPlanOrder);
billingRouter.post('/link', PAY.createPlanLink);
billingRouter.get('/payments/:id', PAY.planPaymentStatus);

// /api/v1/pay – public: the page Razorpay sends the payer back to, and webhooks (signature-checked).
export const payRouter = Router();
payRouter.get('/return', PAY.paymentReturn);
payRouter.post('/webhook/school/:schoolId', PAY.schoolWebhook);
payRouter.post('/webhook/platform', PAY.platformWebhook);
