import RolePermission from '../models/RolePermission.js';
import UserPermission from '../models/UserPermission.js';
import { AcademicYear } from '../models/academic.models.js';
import HttpError from './httpError.js';
import { INHERIT_ACCESS } from '../config/modules.js';
import { activeModuleKeys } from './moduleCatalog.js';

// Settings saved before a module got its own row (e.g. CLASSES split from STUDENTS) follow the parent module's row.
function inherit(map, prefix = '') {
  for (const [child, parent] of Object.entries(INHERIT_ACCESS)) if (!map.has(prefix + child) && map.has(prefix + parent)) map.set(prefix + child, new Set(map.get(prefix + parent)));
  return map;
}

export const ACTIONS = ['view', 'create', 'edit', 'delete'];
// Only the TEACHER role is configurable. PARENT / STUDENT access is fixed by the route rules plus the
// "own child only" filter in family.js, so a setting here can never expose another family's data.
export const EDITABLE_ROLES = ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TEACHER', 'PARENT'];
// Super Admin controls school leadership; School Admin controls teacher and parent access.
export const MANAGED_BY = {
  SCHOOL_ADMIN: 'SUPER_ADMIN',
  PRINCIPAL: 'SUPER_ADMIN',
  CORRESPONDENT: 'SUPER_ADMIN',
  TEACHER: 'SCHOOL_ADMIN',
  PARENT: 'SCHOOL_ADMIN',
};

// moduleKey -> { role -> Set(actions) }. Filled by crudRouter() from the route definitions; used for display + as the default.
const defaults = new Map();
export function registerDefaults(moduleKey, { readRoles, createRoles, editRoles, deleteRoles = ['SCHOOL_ADMIN'] }) {
  const m = defaults.get(moduleKey) || {};
  const add = (roles, a) => roles.forEach((r) => { (m[r] ||= new Set()).add(a); });
  add(readRoles, 'view'); add(createRoles, 'create'); add(editRoles, 'edit'); add(deleteRoles, 'delete');
  defaults.set(moduleKey, m);
}
export const registeredModules = () => [...defaults.keys()];
// What a role can ever do per module, before any setting (the route rules). Parent settings can only narrow this.
export const defaultMatrix = (role) => Object.fromEntries(registeredModules().map((m) => [m, [...(defaults.get(m)?.[role] || [])]]));
export function teacherActionsForModule(moduleKey, roleActions, personalOverrides) {
  return personalOverrides?.has(moduleKey) ? [...personalOverrides.get(moduleKey)] : [...roleActions];
}

// Per-school cache of override rows (platform rows + that school's rows), 20 s TTL.
const cache = new Map();
export const clearPermissionCache = () => { cache.clear(); };

// Per-teacher rows for the school's current academic year: module -> Set(actions). Empty map = no personal setting.
export async function userOverrides(userId, schoolId) {
  const map = new Map();
  // the current academic year; if none is marked current, the year whose dates cover today (sheet 24 Dec #52)
  let year = await AcademicYear.findOne({ schoolId, isCurrent: true }).select('_id').lean();
  if (!year) { const now = new Date(); year = await AcademicYear.findOne({ schoolId, startDate: { $lte: now }, endDate: { $gte: now } }).select('_id').lean(); }
  if (year) for (const r of await UserPermission.find({ userId, academicYearId: year._id }).lean()) map.set(r.moduleKey, new Set(r.actions));
  inherit(map);
  return map;
}
async function overridesFor(schoolId) {
  const key = String(schoolId || 'platform');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.map;
  const rows = await RolePermission.find({ schoolId: { $in: schoolId ? [null, schoolId] : [null] } }).lean();
  const map = new Map();
  for (const r of rows.filter((x) => !x.schoolId)) map.set(`${r.role}:${r.moduleKey}`, new Set(r.actions)); // platform default
  for (const r of rows.filter((x) => x.schoolId)) map.set(`${r.role}:${r.moduleKey}`, new Set(r.actions));  // school override wins
  for (const role of EDITABLE_ROLES) inherit(map, `${role}:`);
  cache.set(key, { at: Date.now(), map });
  return map;
}

/** Matrix for display: module -> actions the role can do (override if any, otherwise built-in default). */
export async function effectiveMatrix(role, schoolId = null, userId = null) {
  const o = await overridesFor(schoolId);
  const mine = role === 'TEACHER' && userId && schoolId ? await userOverrides(userId, schoolId) : null;
  const adminMatrix = ['PRINCIPAL', 'CORRESPONDENT'].includes(role) && schoolId
    ? await effectiveMatrix('SCHOOL_ADMIN', schoolId)
    : null;
  const out = {};
  const modules = new Set([...registeredModules(), ...(await activeModuleKeys())]);
  for (const m of modules) {
    if (role === 'SCHOOL_ADMIN') {            // full access unless the Super Admin narrowed it for this school
      const row = o.get(`SCHOOL_ADMIN:${m}`);
      out[m] = row ? ACTIONS.filter((a) => row.has(a)) : [...ACTIONS];
    } else if (adminMatrix) {
      const row = o.get(`${role}:${m}`);
      const granted = row ? ACTIONS.filter((a) => row.has(a)) : adminMatrix[m] || [];
      out[m] = granted.filter((action) => adminMatrix[m]?.includes(action));
    } else if (role === 'TEACHER') {
      const row = o.get(`TEACHER:${m}`), base = defaults.get(m)?.TEACHER || [];
      out[m] = teacherActionsForModule(m, row ? ACTIONS.filter((a) => row.has(a)) : [...base], mine);
    } else {
      const row = o.get(`${role}:${m}`), base = defaults.get(m)?.[role] || [];
      // PARENT can only be narrowed, never widened beyond what the route allows (their access stays "own child only").
      out[m] = role === 'PARENT' ? [...base].filter((a) => !row || row.has(a)) : [...(row || base)];
    }
    if ((role === 'TEACHER' || role === 'PARENT') && !adminCanView(o, m)) out[m] = [];   // the School Admin cannot hand out what the Super Admin withheld
  }
  return out;
}
// Super Admin hid this module from the school's admin => nobody below the admin gets it either.
const adminCanView = (o, m) => { const row = o.get(`SCHOOL_ADMIN:${m}`); return !row || row.has('view'); };
export async function platformMatrix(role) { // Super Admin view: platform rows only
  const rows = await RolePermission.find({ schoolId: null, role }).lean();
  const o = inherit(new Map(rows.map((r) => [r.moduleKey, new Set(r.actions)])));
  const out = {};
  const modules = new Set([...registeredModules(), ...(await activeModuleKeys())]);
  for (const m of modules) out[m] = [...(o.get(m) || defaults.get(m)?.[role] || [])];
  return out;
}

/**
 * Route gate. `roles` is the route's built-in allow-list (the old authorize(...roles)).
 * SCHOOL_ADMIN, PARENT and STUDENT follow `roles` only. TEACHER follows a saved setting for the module when there is one.
 */
export const gate = (action, roles, moduleKey) => async (req, _res, next) => {
  try {
    const role = req.user?.role, schoolId = req.user?.schoolId;
    let allowed = roles.includes(role) || roles.includes(req.user?.permissionRole);
    if (schoolId && EDITABLE_ROLES.includes(role)) {
      const o = await overridesFor(schoolId);
      const row = o.get(`${role}:${moduleKey}`);
      if (role === 'SCHOOL_ADMIN') { if (row) allowed = allowed && row.has(action); }               // narrowed by the Super Admin
      else if (role === 'PRINCIPAL' || role === 'CORRESPONDENT') {
        const adminRow = o.get(`SCHOOL_ADMIN:${moduleKey}`);
        const leaderAllowed = row ? row.has(action) : !adminRow || adminRow.has(action);
        allowed = allowed && leaderAllowed && (!adminRow || adminRow.has(action));
      }
      else if (role === 'PARENT') { if (row) allowed = allowed && row.has(action); }                // narrowed by the School Admin
      else {                                                                                       // TEACHER
        const mine = await userOverrides(req.user._id, schoolId);
        if (mine.has(moduleKey)) allowed = mine.get(moduleKey).has(action);                           // this teacher's own setting wins for this module
        else if (row) allowed = row.has(action);
      }
      if (role !== 'SCHOOL_ADMIN' && role !== 'PRINCIPAL' && role !== 'CORRESPONDENT' && !adminCanView(o, moduleKey)) allowed = false;
    }
    return allowed ? next() : next(new HttpError(403, 'You do not have permission to perform this action.'));
  } catch (e) { return next(e); }
};

/** Allowed when ANY of the gates allows it (e.g. class lists: the Classes page, or screens that only need a class dropdown). */
export const anyGate = (...gates) => async (req, res, next) => {
  let lastErr = null;
  for (const g of gates) {
    const passed = await new Promise((resolve) => g(req, res, (err) => { lastErr = err || null; resolve(!err); }));
    if (passed) return next();
  }
  return next(lastErr || new HttpError(403, 'You do not have permission to perform this action.'));
};
