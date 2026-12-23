import mongoose from 'mongoose';
import Subscription from '../models/Subscription.js';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { getPlatformSettings } from '../controllers/settings.controller.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { INCLUDED_WITH, expandModules } from '../config/modules.js';
import { activeModuleKeys } from '../utils/moduleCatalog.js';
import { isSchoolAdminRole } from '../utils/roles.js';

// Blocks suspended schools / expired subscriptions, and loads entitled modules.
export const loadTenant = asyncHandler(async (req, _res, next) => {
  if (!req.user.schoolId) throw new HttpError(403, 'A school account is required.');
  const platform = await getPlatformSettings();
  if (platform.maintenanceMode) throw new HttpError(503, platform.maintenanceMessage || 'The platform is under maintenance.');
  const school = await School.findById(req.user.schoolId).select('status');
  if (!school || school.status !== 'ACTIVE') throw new HttpError(403, 'School account is not active.');
  const sub = await Subscription.findOne({ schoolId: req.user.schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } }).sort({ endDate: -1 }).lean();
  if (!sub) throw new HttpError(402, 'Subscription expired. Please renew to continue.');
  const active = new Set(await activeModuleKeys());
  const expanded = expandModules((sub.modules || []).filter((key) => active.has(key)));
  const includedChildren = new Set(Object.keys(INCLUDED_WITH));
  req.tenant = { schoolId: req.user.schoolId, modules: new Set([...expanded].filter((key) => active.has(key) || includedChildren.has(key))), subscription: sub };
  next();
});

// Server-side entitlement: hiding a menu item is not access control.
export const requireModule = (moduleKey) => (req, _res, next) =>
  req.tenant?.modules.has(moduleKey) ? next() : next(new HttpError(403, `Module ${moduleKey} is not part of your subscription.`));

// Branch scope: SCHOOL_ADMIN sees all branches (or one via ?branchId); other roles are pinned to their own branch.
export function branchFilter(req) {
  const f = { schoolId: req.user.schoolId };
  if (isSchoolAdminRole(req.user)) { if (req.query.branchId) { if (!mongoose.isValidObjectId(req.query.branchId)) throw new HttpError(400, 'Invalid branchId.'); f.branchId = new mongoose.Types.ObjectId(req.query.branchId); } }
  else if (req.user.branchId) f.branchId = req.user.branchId;
  return f;
}
