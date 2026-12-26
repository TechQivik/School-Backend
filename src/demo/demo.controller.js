// Super Admin: create / check / delete the sample demo school (runs in the background; the screen polls the status).
import School from '../models/School.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { createDemoSchool, deleteDemoSchool } from './demoSchool.js';

let job = null;   // { status: RUNNING | DONE | FAILED, step, startedAt, result, error }

export const demoStatus = asyncHandler(async (_req, res) => {
  const schools = await School.find({ isDemo: true }).select('name code createdAt').sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: { job, schools } });
});

export const createDemo = asyncHandler(async (req, res) => {
  if (job?.status === 'RUNNING') throw new HttpError(409, 'A demo school is being created now. Please wait.');
  const { code = 'DEMO', name = 'Techqivik Demo School', password, perSection = 25 } = req.body || {};
  if (!password || String(password).length < 10) throw new HttpError(400, 'Choose a password with at least 10 characters for all demo logins.');
  if (await School.exists({ code: String(code).toUpperCase() })) throw new HttpError(409, `School code ${String(code).toUpperCase()} is already used. Choose another code.`);
  job = { status: 'RUNNING', step: 'Starting', startedAt: new Date() };
  const current = job;
  createDemoSchool({ code, name: String(name).slice(0, 120) || 'Techqivik Demo School', password: String(password), perSection, createdBy: req.user._id, onProgress: (step) => { current.step = step; } })
    .then((result) => Object.assign(current, { status: 'DONE', step: 'Done', result, finishedAt: new Date() }))
    .catch((e) => Object.assign(current, { status: 'FAILED', error: e.message || 'Could not create the demo school.', finishedAt: new Date() }));
  res.status(202).json({ success: true, message: 'Creating the demo school. This takes about 1–2 minutes.', data: { job } });
});

export const deleteDemo = asyncHandler(async (req, res) => {
  if (job?.status === 'RUNNING') throw new HttpError(409, 'Please wait until the demo school is created.');
  try {
    const r = await deleteDemoSchool(req.params.schoolId);
    if (job?.result && String(job.result.schoolId) === String(req.params.schoolId)) job = null;
    res.json({ success: true, message: `${r.name} and all its sample data were deleted.`, data: r });
  } catch (e) { throw new HttpError(e.status || 500, e.message); }
});
