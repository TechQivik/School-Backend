import User from '../models/User.js';
import RolePermission from '../models/RolePermission.js';
import { MODULES } from '../config/modules.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ACTIONS, EDITABLE_ROLES, effectiveMatrix, platformMatrix, clearPermissionCache, registeredModules } from '../utils/permissions.js';

const META = {
  SUPER_ADMIN: { label: 'Super Admin', description: 'Platform owner: schools, plans, users and settings. Always full access.', locked: true },
  SCHOOL_ADMIN: { label: 'School Admin', description: "Runs one school. Full access to every module in the school's plan.", locked: true },
  TEACHER: { label: 'Teacher', description: 'Staff login. Choose what teachers can view, add, edit and delete per module.', locked: false },
  PARENT: { label: 'Parent', description: 'Sees only their own child\'s records. Fixed by the system for privacy.', locked: true },
  STUDENT: { label: 'Student', description: 'Sees only their own records. Fixed by the system for privacy.', locked: true },
};

// scope: null = Super Admin (platform defaults), otherwise a schoolId (School Admin's own school)
const scopeOf = (req) => (req.user.role === 'SUPER_ADMIN' ? null : req.user.schoolId);

export const listRoles = asyncHandler(async (req, res) => {
  const scope = scopeOf(req);
  const userFilter = scope ? { schoolId: scope } : {};
  const counts = Object.fromEntries((await User.aggregate([{ $match: userFilter }, { $group: { _id: '$role', n: { $sum: 1 } } }])).map((c) => [c._id, c.n]));
  const roles = Object.entries(META).filter(([k]) => scope ? k !== 'SUPER_ADMIN' : true).map(([key, m]) => ({ key, ...m, userCount: counts[key] || 0 }));
  const matrix = {};
  for (const r of ['TEACHER', 'PARENT', 'STUDENT']) matrix[r] = scope ? await effectiveMatrix(r, scope) : await platformMatrix(r);
  const customised = scope ? await RolePermission.countDocuments({ schoolId: scope }) > 0 : false;
  res.json({ success: true, data: { roles, modules: registeredModules(), actions: ACTIONS, matrix, scope: scope ? 'school' : 'platform', customised } });
});

export const saveRolePermissions = asyncHandler(async (req, res) => {
  const { role } = req.params, scope = scopeOf(req);
  if (!EDITABLE_ROLES.includes(role)) throw new HttpError(400, 'This role is fixed and cannot be edited.');
  const perms = req.body?.permissions;
  if (!perms || typeof perms !== 'object') throw new HttpError(400, 'permissions object is required.');
  const known = new Set(MODULES);
  const ops = [];
  for (const [moduleKey, actions] of Object.entries(perms)) {
    if (!known.has(moduleKey) || !Array.isArray(actions)) throw new HttpError(400, `Invalid module entry: ${moduleKey}`);
    const clean = [...new Set(actions)].filter((a) => ACTIONS.includes(a));
    if (clean.length && !clean.includes('view')) clean.push('view'); // create/edit/delete need view
    ops.push({ updateOne: { filter: { schoolId: scope, role, moduleKey }, update: { $set: { actions: clean } }, upsert: true } });
  }
  if (ops.length) await RolePermission.bulkWrite(ops);
  clearPermissionCache();
  res.json({ success: true, data: { matrix: scope ? await effectiveMatrix(role, scope) : await platformMatrix(role) } });
});

// Super Admin: back to built-in defaults.  School Admin: drop the school's own settings and follow the platform default again.
export const resetRolePermissions = asyncHandler(async (req, res) => {
  if (!EDITABLE_ROLES.includes(req.params.role)) throw new HttpError(400, 'This role is fixed.');
  const scope = scopeOf(req);
  await RolePermission.deleteMany({ schoolId: scope, role: req.params.role });
  clearPermissionCache();
  res.json({ success: true, data: { matrix: scope ? await effectiveMatrix(req.params.role, scope) : await platformMatrix(req.params.role) } });
});
