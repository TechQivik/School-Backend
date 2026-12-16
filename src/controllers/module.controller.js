import Module from '../models/Module.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import Subscription from '../models/Subscription.js';
import RolePermission from '../models/RolePermission.js';
import UserPermission from '../models/UserPermission.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { clearPermissionCache } from '../utils/permissions.js';
import { ensureModuleCatalog } from '../utils/moduleCatalog.js';
import { INCLUDED_WITH } from '../config/modules.js';

const keyPattern = /^[A-Z][A-Z0-9_]*$/;

export const listModules = asyncHandler(async (_req, res) => {
  await ensureModuleCatalog();
  const items = await Module.find({ isDeleted: false }).sort({ sortOrder: 1, name: 1 }).lean();
  res.json({ success: true, data: { items } });
});

export const createModule = asyncHandler(async (req, res) => {
  const key = String(req.body?.key || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  if (!keyPattern.test(key) || !name) throw new HttpError(400, 'A valid module key and name are required.');
  if (Object.hasOwn(INCLUDED_WITH, key)) throw new HttpError(409, 'This module is included with its parent and cannot be added as a separate plan module.');

  const existing = await Module.findOne({ key });
  if (existing && !existing.isDeleted) throw new HttpError(409, 'A module with this key already exists.');
  if (existing) {
    Object.assign(existing, { name, isActive: req.body?.isActive !== false, isDeleted: false });
    await existing.save();
    return res.status(201).json({ success: true, data: { module: existing } });
  }

  const max = await Module.findOne().sort({ sortOrder: -1 }).select('sortOrder').lean();
  const module = await Module.create({ key, name, isActive: req.body?.isActive !== false, sortOrder: (max?.sortOrder ?? -1) + 1 });
  res.status(201).json({ success: true, data: { module } });
});

export const updateModule = asyncHandler(async (req, res) => {
  const update = {};
  if (req.body?.name !== undefined) {
    const name = String(req.body.name).trim();
    if (!name) throw new HttpError(400, 'Module name is required.');
    update.name = name;
  }
  if (req.body?.isActive !== undefined) {
    if (typeof req.body.isActive !== 'boolean') throw new HttpError(400, 'isActive must be a boolean.');
    update.isActive = req.body.isActive;
  }
  if (!Object.keys(update).length) throw new HttpError(400, 'No valid module fields supplied.');

  const module = await Module.findOneAndUpdate(
    { _id: req.params.id, isDeleted: false },
    { $set: update },
    { new: true, runValidators: true },
  );
  if (!module) throw new HttpError(404, 'Module not found.');
  if (update.isActive !== undefined) clearPermissionCache();
  res.json({ success: true, data: { module } });
});

export const updateModuleScreens = asyncHandler(async (req, res) => {
  if (!Array.isArray(req.body?.screens)) throw new HttpError(400, 'screens must be an array.');
  if (req.body.screens.length > 100) throw new HttpError(400, 'A module can have at most 100 screens.');
  const keys = new Set();
  const screens = req.body.screens.map((screen, index) => {
    const key = String(screen?.key || '').trim().toUpperCase();
    const name = String(screen?.name || '').trim();
    if (!keyPattern.test(key) || !name) throw new HttpError(400, 'Every screen requires a valid key and name.');
    if (keys.has(key)) throw new HttpError(400, `Duplicate screen key: ${key}`);
    if (screen.isActive !== undefined && typeof screen.isActive !== 'boolean') throw new HttpError(400, `isActive must be a boolean for screen ${key}.`);
    keys.add(key);
    return { key, name, isActive: screen.isActive !== false, sortOrder: index };
  });
  const module = await Module.findOneAndUpdate(
    { _id: req.params.id, isDeleted: false },
    { $set: { screens } },
    { new: true, runValidators: true },
  );
  if (!module) throw new HttpError(404, 'Module not found.');
  res.json({ success: true, data: { module } });
});

export const deleteModule = asyncHandler(async (req, res) => {
  const module = await Module.findOne({ _id: req.params.id, isDeleted: false });
  if (!module) throw new HttpError(404, 'Module not found.');

  await Promise.all([
    SubscriptionPlan.updateMany({}, { $pull: { modules: module.key } }),
    Subscription.updateMany({}, { $pull: { modules: module.key } }),
    RolePermission.deleteMany({ moduleKey: module.key }),
    UserPermission.deleteMany({ moduleKey: module.key }),
  ]);
  module.isActive = false;
  module.isDeleted = true;
  await module.save();
  clearPermissionCache();
  res.json({ success: true, message: 'Module deleted.' });
});
