import { Router } from 'express';
import { asyncHandler } from './asyncHandler.js';
import HttpError from './httpError.js';
import { requireModule, branchFilter } from '../middleware/tenant.middleware.js';
import { authorize } from '../middleware/auth.middleware.js';

// Tenant-safe CRUD: schoolId/branchId always come from the session, never from the body.
export function crudRouter({ Model, moduleKey, writeRoles = ['SCHOOL_ADMIN'], readRoles = ['SCHOOL_ADMIN', 'TEACHER'], fields, searchFields = ['name'] }) {
  const r = Router();
  r.use(requireModule(moduleKey));
  const pick = (b) => Object.fromEntries(Object.entries(b || {}).filter(([k]) => fields.includes(k) && k !== 'branchId'));

  r.get('/', authorize(...readRoles), asyncHandler(async (req, res) => {
    const { q, page = 1, limit = 20, ...rest } = req.query;
    const filter = branchFilter(req);
    for (const k of fields) if (rest[k] !== undefined && k !== 'branchId') filter[k] = rest[k];
    if (q) filter.$or = searchFields.map((f) => ({ [f]: { $regex: String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }));
    const p = Math.max(1, +page || 1), l = Math.min(100, Math.max(1, +limit || 20));
    const [items, total] = await Promise.all([Model.find(filter).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).lean(), Model.countDocuments(filter)]);
    res.json({ success: true, data: { items, pagination: { page: p, limit: l, total, pages: Math.ceil(total / l) } } });
  }));
  r.post('/', authorize(...writeRoles), asyncHandler(async (req, res) => {
    const branchId = req.user.role === 'SCHOOL_ADMIN' ? req.body.branchId : req.user.branchId;
    if (!branchId) throw new HttpError(400, 'branchId is required.');
    const doc = await Model.create({ ...pick(req.body), schoolId: req.user.schoolId, branchId, createdBy: req.user._id });
    res.status(201).json({ success: true, data: { item: doc } });
  }));
  r.get('/:id', authorize(...readRoles), asyncHandler(async (req, res) => {
    const doc = await Model.findOne({ _id: req.params.id, ...branchFilter(req) }).lean();
    if (!doc) throw new HttpError(404, 'Not found.');
    res.json({ success: true, data: { item: doc } });
  }));
  r.patch('/:id', authorize(...writeRoles), asyncHandler(async (req, res) => {
    const doc = await Model.findOneAndUpdate({ _id: req.params.id, ...branchFilter(req) }, pick(req.body), { new: true, runValidators: true });
    if (!doc) throw new HttpError(404, 'Not found.');
    res.json({ success: true, data: { item: doc } });
  }));
  r.delete('/:id', authorize('SCHOOL_ADMIN'), asyncHandler(async (req, res) => {
    const doc = await Model.findOneAndDelete({ _id: req.params.id, ...branchFilter(req) });
    if (!doc) throw new HttpError(404, 'Not found.');
    res.json({ success: true, message: 'Deleted.' });
  }));
  return r;
}
