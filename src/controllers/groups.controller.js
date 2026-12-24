import { StudentGroup, GROUP_DEFAULTS, ClassRoom, Admission } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { normalizeText } from '../utils/normalize.js';

// Group master: the streams offered in 11th / 12th (Bio-Maths, Computer Science ...). One list per school.
async function ensureDefaults(schoolId) {
  await StudentGroup.updateMany({ schoolId, isActive: { $exists: false } }, { $set: { isActive: true } });
  if (await StudentGroup.exists({ schoolId })) return;
  await StudentGroup.insertMany(GROUP_DEFAULTS.map((name) => ({ schoolId, name, isActive: true })), { ordered: false }).catch(() => {});   // a parallel request may have seeded already
}
export const listGroups = asyncHandler(async (req, res) => {
  await ensureDefaults(req.user.schoolId);
  const q = String(req.query.q || '').trim();   // list search box
  const items = await StudentGroup.find({ schoolId: req.user.schoolId, ...(req.query.active === 'true' ? { isActive: true } : {}), ...(q ? { name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } : {}) }).sort({ name: 1 }).lean();
  res.json({ success: true, data: { items, pagination: { page: 1, limit: items.length, total: items.length, pages: 1 } } });
});
const clean = (v) => { const n = normalizeText('name', String(v ?? '')); if (!n) throw new HttpError(400, 'Group name is required.'); return n; };
export const createGroup = asyncHandler(async (req, res) => {
  const name = clean(req.body?.name);
  if (await StudentGroup.exists({ schoolId: req.user.schoolId, name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })) throw new HttpError(409, 'This group already exists.');
  const item = await StudentGroup.create({ schoolId: req.user.schoolId, name, isActive: req.body?.isActive !== false, createdBy: req.user._id });
  res.status(201).json({ success: true, data: { item } });
});
export const updateGroup = asyncHandler(async (req, res) => {
  const g = await StudentGroup.findOne({ _id: req.params.id, schoolId: req.user.schoolId });
  if (!g) throw new HttpError(404, 'Group not found.');
  const name = req.body?.name === undefined ? g.name : clean(req.body.name), old = g.name;
  if (name !== old && await StudentGroup.exists({ schoolId: req.user.schoolId, name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), _id: { $ne: g._id } })) throw new HttpError(409, 'This group already exists.');
  g.name = name;
  if (req.body?.isActive !== undefined) g.isActive = !!req.body.isActive;
  await g.save();
  if (name !== old) {   // classes and admissions keep the group by name, so rename them together
    await ClassRoom.updateMany({ schoolId: req.user.schoolId, group: old }, { $set: { group: name } });
    await Admission.updateMany({ schoolId: req.user.schoolId, appliedGroup: old }, { $set: { appliedGroup: name } });
  }
  res.json({ success: true, data: { item: g } });
});
export const deleteGroup = asyncHandler(async (req, res) => {
  const g = await StudentGroup.findOne({ _id: req.params.id, schoolId: req.user.schoolId });
  if (!g) throw new HttpError(404, 'Group not found.');
  if (await ClassRoom.exists({ schoolId: req.user.schoolId, group: g.name })) throw new HttpError(409, 'This group is used by a class. Change those classes first.');
  await g.deleteOne();
  res.json({ success: true, message: 'Deleted.' });
});
export const groupNames = async (schoolId) => { await ensureDefaults(schoolId); return (await StudentGroup.find({ schoolId, isActive: true }).select('name').lean()).map((g) => g.name); };
