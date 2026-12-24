import PlatformSettings from '../models/PlatformSettings.js';
import School from '../models/School.js';
import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

let settingsCache = null, settingsAt = 0;
export async function getPlatformSettings() {
  if (settingsCache && Date.now() - settingsAt < 15_000) return settingsCache;
  settingsCache = await PlatformSettings.findOneAndUpdate({ key: 'platform' }, { $setOnInsert: { key: 'platform' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
  settingsAt = Date.now();
  return settingsCache;
}
export const readPlatformSettings = asyncHandler(async (_req, res) => res.json({ success: true, data: { settings: await getPlatformSettings() } }));
export const savePlatformSettings = asyncHandler(async (req, res) => {
  const allowed = ['platformName', 'supportEmail', 'supportPhone', 'currency', 'timezone', 'dateFormat', 'maintenanceMode', 'maintenanceMessage'];
  const update = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  if (update.platformName !== undefined && !String(update.platformName).trim()) throw new HttpError(400, 'Platform name is required.');
  const settings = await PlatformSettings.findOneAndUpdate({ key: 'platform' }, { $set: update, $setOnInsert: { key: 'platform' } }, { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true });
  settingsCache = settings; settingsAt = Date.now();
  res.json({ success: true, data: { settings } });
});

// ---- Any signed-in user: profile + password
export const updateProfile = asyncHandler(async (req, res) => {
  const { name, email } = req.body || {};
  const u = await User.findById(req.user._id);
  if (name !== undefined) { if (!String(name).trim()) throw new HttpError(400, 'Name cannot be empty.'); u.name = String(name).trim(); }
  if (email !== undefined && String(email).toLowerCase().trim() !== u.email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Invalid email.');
    if (await User.exists({ email: String(email).toLowerCase().trim(), _id: { $ne: u._id } })) throw new HttpError(409, 'This email is already in use.');
    u.email = email;
  }
  await u.save();
  res.json({ success: true, data: { user: { id: u._id, name: u.name, email: u.email, role: u.role, schoolId: u.schoolId, branchId: u.branchId } } });
});
export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) throw new HttpError(400, 'Current and new password are required.');
  if (String(newPassword).length < 10) throw new HttpError(400, 'New password must be at least 10 characters.');
  if (newPassword === currentPassword) throw new HttpError(400, 'New password must be different.');
  const u = await User.findById(req.user._id).select('+password');
  if (!(await u.comparePassword(currentPassword))) throw new HttpError(400, 'Current password is incorrect.');
  u.password = newPassword; await u.save();
  res.json({ success: true, message: 'Password changed.' });
});

// ---- School Admin: own school profile
export const readSchoolProfile = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('name code email phone address city state country logoUrl').lean();
  res.json({ success: true, data: { school } });
});
export const saveSchoolProfile = asyncHandler(async (req, res) => {
  const allowed = ['name', 'email', 'phone', 'address', 'city', 'state', 'country', 'logoUrl'];
  const update = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  if (update.name !== undefined && !String(update.name).trim()) throw new HttpError(400, 'School name is required.');
  if (update.logoUrl !== undefined) {   // school logo: a small image (data URL or https link), or '' to remove it
    if (typeof update.logoUrl !== 'string' || (update.logoUrl && !/^(data:image\/(png|jpe?g|webp);base64,|https:\/\/)/i.test(update.logoUrl))) throw new HttpError(400, 'School logo must be a PNG or JPG image.');
    if (update.logoUrl.length > 500000) throw new HttpError(400, 'The logo image is too large. Please use a smaller image.');
  }
  const school = await School.findByIdAndUpdate(req.user.schoolId, update, { returnDocument: 'after', runValidators: true }).select('name code email phone address city state country logoUrl');
  res.json({ success: true, data: { school } });
});
