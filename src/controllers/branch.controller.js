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
  const { schoolId, name, code, address = '', city = '' } = req.body || {};
  if (!schoolId || !name || !code) throw new HttpError(400, 'School, branch name and branch code are required.');
  if (req.user.role !== 'SUPER_ADMIN' && String(req.user.schoolId) !== String(schoolId)) throw new HttpError(403, 'You cannot create a branch for another school.');
  const school = await School.findById(schoolId);
  if (!school) throw new HttpError(404, 'School not found.');
  const branch = await Branch.create({ schoolId, name, code, address, city });
  res.status(201).json({ success: true, data: { branch } });
});
