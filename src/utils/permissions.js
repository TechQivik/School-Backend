import RolePermission from '../models/RolePermission.js';
import HttpError from './httpError.js';

export const ACTIONS = ['view', 'create', 'edit', 'delete'];
// Only the TEACHER role is configurable. PARENT / STUDENT access is fixed by the route rules plus the
// "own child only" filter in family.js, so a setting here can never expose another family's data.
export const EDITABLE_ROLES = ['TEACHER'];

// moduleKey -> { role -> Set(actions) }. Filled by crudRouter() from the route definitions; used for display + as the default.
const defaults = new Map();
export function registerDefaults(moduleKey, { readRoles, createRoles, editRoles }) {
  const m = defaults.get(moduleKey) || {};
  const add = (roles, a) => roles.forEach((r) => { (m[r] ||= new Set()).add(a); });
  add(readRoles, 'view'); add(createRoles, 'create'); add(editRoles, 'edit'); add(['SCHOOL_ADMIN'], 'delete');
  defaults.set(moduleKey, m);
}
export const registeredModules = () => [...defaults.keys()];

// Per-school cache of override rows (platform rows + that school's rows), 20 s TTL.
const cache = new Map();
export const clearPermissionCache = () => cache.clear();
async function overridesFor(schoolId) {
  const key = String(schoolId || 'platform');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.map;
  const rows = await RolePermission.find({ schoolId: { $in: schoolId ? [null, schoolId] : [null] } }).lean();
  const map = new Map();
  for (const r of rows.filter((x) => !x.schoolId)) map.set(`${r.role}:${r.moduleKey}`, new Set(r.actions)); // platform default
  for (const r of rows.filter((x) => x.schoolId)) map.set(`${r.role}:${r.moduleKey}`, new Set(r.actions));  // school override wins
  cache.set(key, { at: Date.now(), map });
  return map;
}

/** Matrix for display: module -> actions the role can do (override if any, otherwise built-in default). */
export async function effectiveMatrix(role, schoolId = null) {
  const o = await overridesFor(schoolId);
  const out = {};
  for (const m of registeredModules()) {
    out[m] = role === 'SCHOOL_ADMIN' ? [...ACTIONS] : [...(o.get(`${role}:${m}`) || defaults.get(m)?.[role] || [])];
  }
  return out;
}
export async function platformMatrix(role) { // Super Admin view: platform rows only
  const rows = await RolePermission.find({ schoolId: null, role }).lean();
  const o = new Map(rows.map((r) => [r.moduleKey, new Set(r.actions)]));
  const out = {};
  for (const m of registeredModules()) out[m] = [...(o.get(m) || defaults.get(m)?.[role] || [])];
  return out;
}

/**
 * Route gate. `roles` is the route's built-in allow-list (the old authorize(...roles)).
 * SCHOOL_ADMIN, PARENT and STUDENT follow `roles` only. TEACHER follows a saved setting for the module when there is one.
 */
export const gate = (action, roles, moduleKey) => async (req, _res, next) => {
  try {
    const role = req.user?.role;
    let allowed = roles.includes(role);
    if (EDITABLE_ROLES.includes(role) && req.user.schoolId) {
      const o = (await overridesFor(req.user.schoolId)).get(`${role}:${moduleKey}`);
      if (o) allowed = o.has(action);
    }
    return allowed ? next() : next(new HttpError(403, 'You do not have permission to perform this action.'));
  } catch (e) { return next(e); }
};
