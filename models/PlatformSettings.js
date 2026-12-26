import mongoose from 'mongoose';
// Singleton document (key = 'platform').
const s = new mongoose.Schema({
  key: { type: String, default: 'platform', unique: true },
  platformName: { type: String, default: 'SchoolFlow', trim: true, maxlength: 80 },
  supportEmail: { type: String, default: '', trim: true, lowercase: true },
  supportPhone: { type: String, default: '', trim: true },
  currency: { type: String, default: 'INR', enum: ['INR', 'USD', 'AED', 'GBP', 'EUR'] },
  timezone: { type: String, default: 'Asia/Kolkata' },
  dateFormat: { type: String, default: 'DD-MM-YYYY', enum: ['DD-MM-YYYY', 'YYYY-MM-DD', 'MM-DD-YYYY'] },
  maintenanceMode: { type: Boolean, default: false }, // blocks school logins/API; Super Admin unaffected
  maintenanceMessage: { type: String, default: 'We are upgrading the platform. Please try again shortly.', maxlength: 300 },
}, { timestamps: true });
export default mongoose.model('PlatformSettings', s);
