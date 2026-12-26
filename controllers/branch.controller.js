import mongoose from 'mongoose';
import Branch from '../models/Branch.js';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
export const listBranches = asyncHandler(async (req, res) => {
  const filter = req.user.role === 'SUPER_ADMIN' ? (req.query.schoolId ? { schoolId: req.query.schoolId } : {}) : { schoolId: req.user.schoolId };
  const items = await Branch.find(filter).populate('schoolId', 'name code').sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: { items } });
});
export const createBranch = asyncHandler(async (req, res) => {
  const { name, code, address = '', city = '', phone = '', incharge = '', parentBranchId } = req.body || {};
  let { schoolId } = req.body || {};
  // a sub-branch only needs its main branch: the school comes from it
  const parent = parentBranchId ? await Branch.findById(parentBranchId) : null;
  if (parentBranchId && !parent) throw new HttpError(404, 'Main branch not found.');
  if (parent) schoolId = String(parent.schoolId);
  if (!schoolId || !name || !code) throw new HttpError(400, 'School, branch name and branch code are required.');
  if (req.user.role !== 'SUPER_ADMIN' && String(req.user.schoolId) !== String(schoolId)) throw new HttpError(403, 'You cannot create a branch for another school.');
  const school = await School.findById(schoolId);
  if (!school) throw new HttpError(404, 'School not found.');
  if (parent?.parentBranchId) throw new HttpError(400, 'A sub-branch can only be created under a main branch.');
  const branch = await Branch.create({ schoolId, name, code, address, city, phone, incharge, parentBranchId: parent?._id || null });
  res.status(201).json({ success: true, data: { branch } });
});

async function ownBranch(req) {
  const filter = { _id: req.params.id };
  if (req.user.role !== 'SUPER_ADMIN') filter.schoolId = req.user.schoolId;
  const b = await Branch.findOne(filter);
  if (!b) throw new HttpError(404, 'Branch not found.');
  return b;
}
export const updateBranch = asyncHandler(async (req, res) => {
  const b = await ownBranch(req);
  const { name, address, city, isActive, phone, incharge } = req.body || {};
  if (name !== undefined) { if (!String(name).trim()) throw new HttpError(400, 'Branch name is required.'); b.name = String(name).trim(); }
  if (address !== undefined) b.address = address;
  if (city !== undefined) b.city = city;
  if (phone !== undefined) b.phone = phone;
  if (incharge !== undefined) b.incharge = incharge;
  if (isActive !== undefined) { if (b.isMain && !isActive) throw new HttpError(400, 'The main branch cannot be deactivated.'); b.isActive = !!isActive; }
  await b.save();
  res.json({ success: true, data: { branch: b } });
});
export const deleteBranch = asyncHandler(async (req, res) => {
  const b = await ownBranch(req);
  if (b.isMain) throw new HttpError(400, 'The main branch cannot be deleted.');
  if (await Branch.exists({ parentBranchId: b._id })) throw new HttpError(409, 'This branch still has sub-branches. Delete or move them first.');
  for (const name of mongoose.modelNames()) {
    const Model = mongoose.model(name);
    if (name === 'Branch' || !Model.schema.path('branchId')) continue;
    if (await Model.exists({ branchId: b._id })) throw new HttpError(409, `This branch still has ${name} records. Move or delete them first, or deactivate the branch.`);
  }
  await b.deleteOne();
  res.json({ success: true, message: 'Branch deleted.' });
});
