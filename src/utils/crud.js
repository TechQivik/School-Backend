import { Router } from 'express';
import { asyncHandler } from './asyncHandler.js';
import { validateRecord } from './validation.js';
import HttpError from './httpError.js';
import { requireModule, branchFilter } from '../middleware/tenant.middleware.js';
import { anyGate, gate, registerDefaults } from './permissions.js';
import { familyFilter, isFamily, loadFamily } from './family.js';
import { normalizeText } from './normalize.js';
import { isSchoolAdminRole } from './roles.js';

/** Builds the read filter: tenant/branch, plus the family restriction for parents and students. */
export async function readFilter(req, path) {
  const filter = branchFilter(req);
  if (!isFamily(req)) return filter;
  const extra = familyFilter(path, await loadFamily(req), req.user.role, req.user._id);
  return extra ? { $and: [filter, extra] } : filter;
}

// Tenant-safe CRUD: schoolId/branchId always come from the session, never from the body.
// Options:
//   path          module path, used to apply the parent/student (family) restrictions
//   updateRoles   who may PATCH (defaults to writeRoles)
//   beforeCreate  async (req, data) => ({ data, branchId? }) — validate / adjust a new record before saving
//   afterCreate   async (req, doc) — side effects after a record is saved (e.g. send a notification)
//   beforeUpdate  async (req, data, existing) => data — validate / recalculate before a PATCH is saved
//   readExtra     async (req) => mongo filter | null — extra read restriction (e.g. notification dates)
export function crudRouter({ Model, moduleKey, path, writeRoles = ['SCHOOL_ADMIN'], readRoles = ['SCHOOL_ADMIN', 'TEACHER'], updateRoles, deleteRoles = ['SCHOOL_ADMIN'], fields, searchFields = ['name'], searchExtra, decorateItems, viewAlso, beforeCreate, afterCreate, beforeUpdate, afterUpdate, beforeDelete, afterDelete, readExtra }) {
  const r = Router();
  registerDefaults(moduleKey, { readRoles, createRoles: writeRoles, editRoles: updateRoles || writeRoles, deleteRoles });
  r.use(requireModule(moduleKey));
  const pick = (b) => Object.fromEntries(Object.entries(b || {}).filter(([k]) => fields.includes(k) && k !== 'branchId').map(([k, v]) => [k, normalizeText(k, v)]));

  // viewAlso: another module whose View also allows reading this list (Classes are a dropdown on many Students screens)
  const viewGate = viewAlso ? anyGate(gate('view', readRoles, moduleKey), gate('view', readRoles, viewAlso)) : gate('view', readRoles, moduleKey);
  r.get('/', viewGate, asyncHandler(async (req, res) => {
    const { q, page = 1, limit = 20, ...rest } = req.query;
    const base = await readFilter(req, path);
    const parts = [base];
    const extraRead = readExtra ? await readExtra(req) : null; if (extraRead) parts.push(extraRead);
    const exact = {};
    for (const k of fields) if (rest[k] !== undefined && k !== 'branchId') exact[k] = rest[k];
    if (Object.keys(exact).length) parts.push(exact);
    if (q) {
      const regex = String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const alternatives = searchFields.map((f) => ({ [f]: { $regex: regex, $options: 'i' } }));
      if (searchExtra) alternatives.push(...(await searchExtra(req, regex) || []));
      if (alternatives.length) parts.push({ $or: alternatives });
    }
    const filter = parts.length === 1 ? base : { $and: parts };
    const p = Math.max(1, +page || 1), l = Math.min(100, Math.max(1, +limit || 20));
    const [records, total] = await Promise.all([Model.find(filter).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).lean(), Model.countDocuments(filter)]);
    const items = decorateItems ? await decorateItems(req, records) : records;
    res.json({ success: true, data: { items, pagination: { page: p, limit: l, total, pages: Math.ceil(total / l) } } });
  }));
  r.post('/', gate('create', writeRoles, moduleKey), asyncHandler(async (req, res) => {
    let data = pick(req.body);
    let branchId = isSchoolAdminRole(req.user) ? req.body.branchId : req.user.branchId;
    if (beforeCreate) {
      const out = await beforeCreate(req, data); // must return { data, branchId? }
      data = out.data;
      if (out.branchId) branchId = out.branchId;
    }
    if (!branchId) throw new HttpError(400, 'branchId is required.');
    await validateRecord(path, Model, req, data, null, branchId); // duplicates, dates, phone numbers … (utils/validation.js)
    const doc = await Model.create({ ...data, schoolId: req.user.schoolId, branchId, createdBy: req.user._id });
    if (afterCreate) await afterCreate(req, doc);
    res.status(201).json({ success: true, data: { item: doc } });
  }));
  r.get('/:id', viewGate, asyncHandler(async (req, res) => {
    const extraRead = readExtra ? await readExtra(req) : null;
    const doc = await Model.findOne({ $and: [{ _id: req.params.id }, await readFilter(req, path), ...(extraRead ? [extraRead] : [])] }).lean();
    if (!doc) throw new HttpError(404, 'Not found.');
    const [item] = decorateItems ? await decorateItems(req, [doc]) : [doc];   // same extra fields as the list (names …)
    res.json({ success: true, data: { item } });
  }));
  r.patch('/:id', gate('edit', updateRoles || writeRoles, moduleKey), asyncHandler(async (req, res) => {
    let patch = pick(req.body);
    const existing = await Model.findOne({ _id: req.params.id, ...branchFilter(req) }).lean();
    if (!existing) throw new HttpError(404, 'Not found.');
    if (beforeUpdate) {
      patch = await beforeUpdate(req, patch, existing);
    }
    await validateRecord(path, Model, req, patch, existing); // same checks when editing
    const doc = await Model.findOneAndUpdate({ _id: req.params.id, ...branchFilter(req) }, patch, { new: true, runValidators: true });
    if (!doc) throw new HttpError(404, 'Not found.');
    if (afterUpdate) await afterUpdate(req, doc, existing);
    res.json({ success: true, data: { item: doc } });
  }));
  r.delete('/:id', gate('delete', deleteRoles, moduleKey), asyncHandler(async (req, res) => {
    const existing = await Model.findOne({ _id: req.params.id, ...branchFilter(req) });
    if (!existing) throw new HttpError(404, 'Not found.');
    if (beforeDelete) await beforeDelete(req, existing);
    const doc = await Model.findOneAndDelete({ _id: req.params.id, ...branchFilter(req) });
    if (!doc) throw new HttpError(404, 'Not found.');
    if (afterDelete) await afterDelete(req, doc);
    res.json({ success: true, message: 'Deleted.' });
  }));
  return r;
}
