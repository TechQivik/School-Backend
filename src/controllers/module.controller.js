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
const normalizeScreenName = value => {
  const normalized = value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
  return normalized.endsWith('ies') ? `${normalized.slice(0, -3)}y`
    : normalized.endsWith('s') && !normalized.endsWith('ss') ? normalized.slice(0, -1) : normalized;
};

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
  const keys = new Set(), names = new Set();
  const screens = req.body.screens.map((screen, index) => {
    const key = String(screen?.key || '').trim().toUpperCase();
    const name = String(screen?.name || '').trim();
    if (!keyPattern.test(key) || !name) throw new HttpError(400, 'Every screen requires a valid key and name.');
    if (keys.has(key)) throw new HttpError(400, `Duplicate screen key: ${key}`);
    const normalizedName = normalizeScreenName(name);
    if (names.has(normalizedName)) throw new HttpError(400, `Duplicate screen name: ${name}`);
    if (screen.isActive !== undefined && typeof screen.isActive !== 'boolean') throw new HttpError(400, `isActive must be a boolean for screen ${key}.`);
    keys.add(key);
    names.add(normalizedName);
    if (!Array.isArray(screen.fields || [])) throw new HttpError(400, `Fields must be an array for screen ${key}.`);
    if ((screen.fields || []).length > 50) throw new HttpError(400, `Screen ${key} can have at most 50 fields.`);
    const fieldKeys = new Set();
    const fields = (screen.fields || []).map((field, fieldIndex) => {
      const fieldKey = String(field?.key || '').trim().toUpperCase();
      const label = String(field?.label || '').trim();
      const type = String(field?.type || '');
      if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(fieldKey) || !label) {
        throw new HttpError(400, `Every field in screen ${key} requires a valid name and label.`);
      }
      if (fieldKeys.has(fieldKey)) throw new HttpError(400, `Duplicate field name: ${fieldKey}`);
      if (!['text', 'number', 'date', 'textarea', 'select', 'checkbox', 'radio'].includes(type)) {
        throw new HttpError(400, `Invalid field type for ${fieldKey}.`);
      }
      if (field.required !== undefined && typeof field.required !== 'boolean') {
        throw new HttpError(400, `Required must be a boolean for field ${fieldKey}.`);
      }
      const options = field.options || [];
      if (!Array.isArray(options) || options.length > 100) throw new HttpError(400, `Field ${fieldKey} can have at most 100 options.`);
      if (['select', 'radio'].includes(type) && !options.length) {
        throw new HttpError(400, `Field ${fieldKey} needs at least one option.`);
      }
      const optionValues = new Set();
      const cleanOptions = options.map(option => {
        const optionLabel = String(option?.label || '').trim();
        const value = String(option?.value || '').trim();
        if (!optionLabel || !value) throw new HttpError(400, `Every option for ${fieldKey} needs a label and value.`);
        if (optionValues.has(value.toLocaleLowerCase())) throw new HttpError(400, `Duplicate option value for ${fieldKey}: ${value}`);
        optionValues.add(value.toLocaleLowerCase());
        return { label: optionLabel, value };
      });
      const min = field.min === '' || field.min == null ? undefined : Number(field.min);
      const max = field.max === '' || field.max == null ? undefined : Number(field.max);
      if (type === 'number' && ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max)) || (min !== undefined && max !== undefined && min > max))) {
        throw new HttpError(400, `Enter a valid minimum and maximum for ${fieldKey}.`);
      }
      fieldKeys.add(fieldKey);
      return {
        key: fieldKey, label, type, required: field.required === true,
        placeholder: String(field.placeholder || '').trim(),
        options: cleanOptions, min: type === 'number' ? min : undefined, max: type === 'number' ? max : undefined,
        rows: type === 'textarea' ? Math.min(12, Math.max(2, Number(field.rows) || 4)) : undefined,
        sortOrder: fieldIndex,
      };
    });
    return { key, name, isActive: screen.isActive !== false, sortOrder: index, fields };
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
