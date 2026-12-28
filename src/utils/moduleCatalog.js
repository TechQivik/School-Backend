import Module from '../models/Module.js';
import { MODULES } from '../config/modules.js';

const NAMES = { LOGISTICS: 'Transport Logistics' };
const titleFromKey = (key) => NAMES[key] || key.toLowerCase().split('_').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');

export async function ensureModuleCatalog() {
  const keys = MODULES;
  if (!keys.length) return;
  const existing = new Set(await Module.find({ key: { $in: keys } }).distinct('key'));
  const missing = keys.filter((key) => !existing.has(key));
  if (!missing.length) return;
  await Module.bulkWrite(missing.map((key) => ({
    updateOne: {
      filter: { key },
      update: { $setOnInsert: { key, name: titleFromKey(key), isActive: true, isDeleted: false, sortOrder: keys.indexOf(key) } },
      upsert: true,
    },
  })));
}

export async function activeModuleKeys() {
  await ensureModuleCatalog();
  return Module.find({ isActive: true, isDeleted: false }).distinct('key');
}
