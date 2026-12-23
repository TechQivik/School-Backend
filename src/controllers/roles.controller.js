import mongoose from 'mongoose';
import User from '../models/User.js';
import School from '../models/School.js';
import Subscription from '../models/Subscription.js';
import RolePermission from '../models/RolePermission.js';
import { expandModules, INCLUDED_WITH } from '../config/modules.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ACTIONS, MANAGED_BY, defaultMatrix, effectiveMatrix, platformMatrix, clearPermissionCache } from '../utils/permissions.js';
import { activeModuleKeys } from '../utils/moduleCatalog.js';
import Module from '../models/Module.js';

// Who decides what:
//   Super Admin  -> what each school's SCHOOL ADMIN can open (per school, within the school's plan)
//   School Admin -> what that school's TEACHER and PARENT logins can open (only from what the School Admin itself has)
// Teacher / Parent settings are read-only for the Super Admin; the Student role is fixed.
const META = {
  SCHOOL_ADMIN: { label: 'School Admin', description: 'Runs one school. The Super Admin decides which modules appear for them.' },
  PRINCIPAL: { label: 'Principal', description: 'School leadership access set by the Super Admin, limited to the School Admin’s enabled modules.' },
  CORRESPONDENT: { label: 'Correspondent', description: 'School leadership access set by the Super Admin, limited to the School Admin’s enabled modules.' },
  TEACHER: { label: 'Teacher', description: 'Staff login. The School Admin decides which modules appear for teachers.' },
  PARENT: { label: 'Parent', description: 'Sees only their own child\'s records. The School Admin decides which modules appear (mobile app).' },
  STUDENT: { label: 'Student', description: 'Sees only their own records. Fixed by the system.' },
};
const isSuper = (req) => req.user.role === 'SUPER_ADMIN';

// null = platform default (legacy, Super Admin without a school), otherwise a schoolId
async function scopeOf(req) {
  if (!isSuper(req)) return req.user.schoolId;
  const id = req.query.schoolId;
  if (!id) return null;
  if (!mongoose.isValidObjectId(id) || !(await School.exists({ _id: id }))) throw new HttpError(404, 'School not found.');
  return new mongoose.Types.ObjectId(id);
}
const canEdit = (req, role, scope) => (isSuper(req)
  ? (scope ? ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'].includes(role) : role === 'TEACHER')
  : ['TEACHER', 'PARENT'].includes(role));

async function planModules(scope) {
  const active = await activeModuleKeys();
  const all = new Set(active);
  for (const [child, parent] of Object.entries(INCLUDED_WITH)) if (active.includes(parent)) all.add(child);
  if (!scope) return [...all];
  const sub = await Subscription.findOne({ schoolId: scope, status: 'ACTIVE', endDate: { $gte: new Date() } }).select('modules').lean();
  if (!sub) return [...all];
  const expanded = expandModules((sub.modules || []).filter((key) => active.includes(key)));
  return [...all].filter((moduleKey) => expanded.has(moduleKey));
}

export const listRoles = asyncHandler(async (req, res) => {
  const scope = await scopeOf(req);
  const counts = Object.fromEntries((await User.aggregate([{ $match: scope ? { schoolId: scope } : {} }, { $group: { _id: '$role', n: { $sum: 1 } } }])).map((c) => [c._id, c.n]));
  const keys = scope
    ? isSuper(req)
      ? ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TEACHER', 'PARENT', 'STUDENT']
      : ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']
    : ['TEACHER'];
  const roles = keys.map((key) => ({ key, ...META[key], userCount: counts[key] || 0, editable: canEdit(req, key, scope), managedBy: MANAGED_BY[key] || null, locked: !canEdit(req, key, scope) }));
  const matrix = {};
  for (const r of keys) matrix[r] = scope ? await effectiveMatrix(r, scope) : await platformMatrix(r);
  const schoolAdminMatrix = scope ? matrix.SCHOOL_ADMIN || await effectiveMatrix('SCHOOL_ADMIN', scope) : null;
  let modules = await planModules(scope);
  if (!isSuper(req)) modules = modules.filter((m) => matrix.SCHOOL_ADMIN[m]?.includes('view'));   // the School Admin can only hand out what it has itself
  const customised = scope ? await RolePermission.countDocuments({ schoolId: scope }) > 0 : false;
  const customisedBy = scope ? Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await RolePermission.countDocuments({ schoolId: scope, role: k }) > 0]))) : {};
  const moduleRows = await Module.find({ key: { $in: modules }, isActive: true, isDeleted: false }).select('key name screens').lean();
  const moduleLabels = Object.fromEntries(moduleRows.map(({ key, name }) => [key, name]));
  const moduleScreens = Object.fromEntries(moduleRows.map(({ key, screens }) => [key, (screens || []).filter((screen) => screen.isActive)]));
  res.json({ success: true, data: { roles, modules, moduleLabels, moduleScreens, actions: ACTIONS, matrix, ceiling: { PARENT: defaultMatrix('PARENT'), PRINCIPAL: schoolAdminMatrix, CORRESPONDENT: schoolAdminMatrix }, scope: scope ? 'school' : 'platform', customised, customisedBy } });
});

export const saveRolePermissions = asyncHandler(async (req, res) => {
  const { role } = req.params, scope = await scopeOf(req);
  if (!META[role]) throw new HttpError(400, 'Unknown role.');
  if (!canEdit(req, role, scope)) throw new HttpError(403, MANAGED_BY[role] ? `The ${META[role].label} setting is managed by the ${MANAGED_BY[role] === 'SUPER_ADMIN' ? 'Super Admin' : 'School Admin'}.` : 'This role is fixed and cannot be edited.');
  const perms = req.body?.permissions;
  if (!perms || typeof perms !== 'object') throw new HttpError(400, 'permissions object is required.');
  const known = new Set(await planModules(scope));
  const leadershipRole = ['PRINCIPAL', 'CORRESPONDENT'].includes(role);
  const adminMatrix = !isSuper(req) || leadershipRole ? await effectiveMatrix('SCHOOL_ADMIN', scope) : null;
  const ops = [];
  for (const [moduleKey, actions] of Object.entries(perms)) {
    if (!known.has(moduleKey) || !Array.isArray(actions)) throw new HttpError(400, `Invalid module entry: ${moduleKey}`);
    let clean = [...new Set(actions)].filter((a) => ACTIONS.includes(a));
    if (role === 'PARENT') clean = clean.filter((a) => defaultMatrix('PARENT')[moduleKey]?.includes(a));   // a parent can never get more than the route allows
    if (adminMatrix) {
      clean = adminMatrix[moduleKey]?.includes('view')
        ? clean.filter((action) => adminMatrix[moduleKey].includes(action))
        : [];
    }
    if (clean.length && !clean.includes('view')) clean.push('view'); // create/edit/delete need view
    ops.push({ updateOne: { filter: { schoolId: scope, role, moduleKey }, update: { $set: { actions: clean } }, upsert: true } });
  }
  if (ops.length) await RolePermission.bulkWrite(ops);
  clearPermissionCache();
  res.json({ success: true, data: { matrix: scope ? await effectiveMatrix(role, scope) : await platformMatrix(role) } });
});

// Back to the defaults. Super Admin (with a school): that school's admin becomes full-access again. School Admin: teacher / parent follow the defaults again.
export const resetRolePermissions = asyncHandler(async (req, res) => {
  const scope = await scopeOf(req), { role } = req.params;
  if (!META[role] || !canEdit(req, role, scope)) throw new HttpError(403, 'You cannot change this role.');
  await RolePermission.deleteMany({ schoolId: scope, role });
  clearPermissionCache();
  res.json({ success: true, data: { matrix: scope ? await effectiveMatrix(role, scope) : await platformMatrix(role) } });
});
