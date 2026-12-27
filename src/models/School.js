import mongoose from 'mongoose';

const schoolSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 180 },
  code: { type: String, required: true, uppercase: true, trim: true, unique: true },
  email: { type: String, lowercase: true, trim: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  address: { type: String, trim: true, default: '' },
  // school gate on the map: bus trips to school end here (set by the admin or the driver)
  location: { lat: Number, lng: Number },
  udiseCode: String,   // 11-digit UDISE+ school code (shown on the UDISE+ export)
  isDemo: { type: Boolean, default: false },   // made by Super Admin → Demo school (sample data; can be deleted in one step)
  onlineAdmission: { enabled: { type: Boolean, default: false }, note: String, classes: [String], lastNo: { type: Number, default: 0 } },
  idCardDesign: Object,   // chosen ID card / hall ticket design (theme, colours, layout, fields)
  whatsapp: { enabled: { type: Boolean, default: false }, template: { type: String, default: 'school_alert' }, language: { type: String, default: 'en' },
    events: { type: [String], default: ['ATTENDANCE', 'FEE_INVOICE', 'FEE_DUE', 'TRANSPORT', 'RESULTS', 'NOTICE'] }, dailyLimit: { type: Number, default: 1000 } },
  // School Website Builder – set by the Super Admin (who may use it, which type, limits, premium access).
  websiteAccess: { enabled: { type: Boolean, default: false }, type: { type: String, enum: ['STATIC', 'DYNAMIC'], default: 'STATIC' },
    maxPages: { type: Number, default: 10 }, extraPages: { type: Number, default: 0 }, premiumTemplates: { type: Boolean, default: false },
    premiumComponents: { type: Boolean, default: false }, allowedTemplates: [String], mediaLimitMb: { type: Number, default: 100 },
    customDomain: { type: String, default: '' }, priceNote: { type: String, default: '' }, enabledAt: Date },
  privacy: { contactName: String, contactEmail: String, contactPhone: String, retentionYears: { type: Number, default: 3 }, extraText: String, version: { type: String, default: '1.0' } },
  // School bus settings (Transport settings page). Nothing about alerts / intervals is hard-coded.
  transportSettings: {
    alertMinutes: { type: Number, default: 10 },      // "bus arriving" when the bus is this many minutes from the stop
    repeatMinutes: { type: Number, default: 2 },      // repeat the alert until the parent taps OK
    maxReminders: { type: Number, default: 10 },
    gpsIntervalSec: { type: Number, default: 5 },     // how often the driver's phone sends its location
    notifyPickup: { type: Boolean, default: true },   // tell parents when the child is picked up / dropped
    collectLocation: { type: Boolean, default: true },// ask parents of bus students to confirm their home location
  },
  city: { type: String, trim: true, default: '' },
  state: { type: String, trim: true, default: '' },
  country: { type: String, trim: true, default: 'India' },
  theme: { type: String, enum: ['BLUE', 'GREEN', 'VIOLET', 'ROSE', 'AMBER'], default: 'BLUE' },
  logoUrl: { type: String, default: '' },
  branding: {
    buttonColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    textColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    backgroundColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    modalBackgroundColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    modalTextColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    modalButtonColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
  },
  certificateDesign: {
    accentColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '#1d63ed' },
    borderColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '#b48214' },
    classTeacherLabel: { type: String, trim: true, maxlength: 40, default: 'Class Teacher' },
    principalLabel: { type: String, trim: true, maxlength: 40, default: 'Principal' },
    footerText: { type: String, trim: true, maxlength: 120, default: 'This is a computer generated certificate.' },
  },
  status: { type: String, enum: ['ACTIVE', 'PENDING', 'SUSPENDED'], default: 'PENDING', index: true },
  chatSettings: {
    enabled: { type: Boolean, default: true },
    parentTeacherEnabled: { type: Boolean, default: true },
    parentSchoolEnabled: { type: Boolean, default: true },
  },
  leaveSettings: {
    duplicateBlockTypes: { type: [String], enum: ['LEAVE', 'OD', 'PERMISSION'], default: ['LEAVE', 'OD'] },
  },
  // Online fee payment: the school's own Razorpay account (secrets are stored encrypted, see utils/razorpay.js).
  onlinePayments: {
    enabled: { type: Boolean, default: false },
    keyId: { type: String, trim: true, default: '' },
    keySecretEnc: { type: String, default: '', select: false },
    webhookSecretEnc: { type: String, default: '', select: false },
    updatedAt: Date,
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
export default mongoose.model('School', schoolSchema);
