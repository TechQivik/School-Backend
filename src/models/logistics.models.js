// Transport Logistics (add-on module LOGISTICS, needs TRANSPORT): vehicles, drivers & attendants, fuel, maintenance,
// expenses, special trips, boarding cards, incidents / SOS, parent transport requests, safety alerts, settings and audit log.
// Routes, stops, live GPS trips, pickup / drop marks and transport fees stay in the existing Transport module (ops.models.js).
import mongoose from 'mongoose';
import { oid, tenantModel } from './_base.js';

export const VEHICLE_TYPES = ['BUS', 'MINI_BUS', 'VAN', 'CAR', 'AUTO', 'OTHER'];
export const VEHICLE_STATUS = ['AVAILABLE', 'ON_TRIP', 'MAINTENANCE', 'BREAKDOWN', 'INACTIVE'];
export const VEHICLE_DOCS = ['RC', 'INSURANCE', 'PERMIT', 'FITNESS', 'POLLUTION', 'ROAD_TAX', 'OTHER'];
export const STAFF_DOCS = ['DRIVING_LICENCE', 'POLICE_VERIFICATION', 'MEDICAL', 'ID_PROOF', 'BADGE', 'OTHER'];
const doc = { type: { type: String }, number: String, issuedOn: Date, expiresOn: Date, note: String, _id: false };

export const Vehicle = tenantModel('Vehicle', {
  regNo: { type: String, required: true, trim: true, uppercase: true },
  type: { type: String, enum: VEHICLE_TYPES, default: 'BUS' }, make: String, model: String, year: Number, color: String,
  capacity: { type: Number, required: true, min: 1, max: 120 },
  fuelType: { type: String, enum: ['DIESEL', 'PETROL', 'CNG', 'ELECTRIC', 'OTHER'], default: 'DIESEL' },
  ownership: { type: String, enum: ['OWNED', 'HIRED'], default: 'OWNED' }, vendorName: String,
  status: { type: String, enum: VEHICLE_STATUS, default: 'AVAILABLE' },
  odometerKm: { type: Number, default: 0 }, expectedKmpl: Number,
  lastLocation: { lat: Number, lng: Number, speed: Number, at: Date, _id: false },
  gpsDeviceId: String, rfidReaderId: String,   // hardware ids (Logistics → Settings → Integrations)
  documents: [doc], notes: String,
}, [[{ schoolId: 1, regNo: 1 }, { unique: true }]]);

export const TransportStaff = tenantModel('TransportStaff', {
  kind: { type: String, enum: ['DRIVER', 'ATTENDANT'], required: true },
  name: { type: String, required: true, trim: true }, phone: { type: String, required: true }, altPhone: String, address: String,
  userId: oid('User'),   // app login (role DRIVER / ATTENDANT), optional
  licenceNo: String, licenceType: String, licenceExpiry: Date, badgeNo: String, experienceYears: Number,
  verification: { type: String, enum: ['PENDING', 'VERIFIED', 'REJECTED'], default: 'PENDING' }, verifiedOn: Date,
  emergencyName: String, emergencyPhone: String, bloodGroup: String,
  monthlySalary: Number, joinedOn: Date,
  routeId: oid('TransportRoute'), vehicleId: oid('Vehicle'), shift: { type: String, enum: ['MORNING', 'EVENING', 'BOTH'], default: 'BOTH' },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
  documents: [doc],
}, [[{ schoolId: 1, kind: 1, status: 1 }]]);

export const StaffDuty = tenantModel('StaffDuty', {
  staffId: oid('TransportStaff', { required: true }), date: { type: String, required: true },   // YYYY-MM-DD
  status: { type: String, enum: ['PRESENT', 'ABSENT', 'LEAVE', 'HALF_DAY'], required: true }, inTime: String, outTime: String, note: String, markedBy: oid('User'),
}, [[{ schoolId: 1, staffId: 1, date: 1 }, { unique: true }]]);

export const FuelLog = tenantModel('FuelLog', {
  vehicleId: oid('Vehicle', { required: true }), date: { type: Date, required: true },
  litres: { type: Number, required: true, min: 0.1 }, pricePerLitre: Number, amount: { type: Number, required: true, min: 0 },
  odometerKm: { type: Number, required: true, min: 0 }, fullTank: { type: Boolean, default: true },
  station: String, billNo: String, kmpl: Number, abnormal: { type: Boolean, default: false }, note: String,
}, [[{ schoolId: 1, vehicleId: 1, date: -1 }]]);

export const VehicleService = tenantModel('VehicleService', {
  vehicleId: oid('Vehicle', { required: true }),
  type: { type: String, enum: ['SERVICE', 'REPAIR', 'TYRES', 'BATTERY', 'INSURANCE_RENEWAL', 'PERMIT_RENEWAL', 'FITNESS_RENEWAL', 'INSPECTION', 'OTHER'], default: 'SERVICE' },
  status: { type: String, enum: ['SCHEDULED', 'IN_PROGRESS', 'DONE', 'CANCELLED'], default: 'SCHEDULED' },
  date: { type: Date, required: true }, odometerKm: Number, cost: { type: Number, default: 0 }, vendor: String, description: String,
  nextDueDate: Date, nextDueKm: Number, invoiceNo: String,
}, [[{ schoolId: 1, vehicleId: 1, date: -1 }]]);

export const EXPENSE_CATEGORIES = ['FUEL', 'REPAIR', 'SALARY', 'TOLL', 'PERMIT', 'INSURANCE', 'TAX', 'PARKING', 'CLEANING', 'OTHER'];
export const TransportExpense = tenantModel('TransportExpense', {
  category: { type: String, enum: EXPENSE_CATEGORIES, required: true }, amount: { type: Number, required: true, min: 0 },
  date: { type: Date, required: true }, vehicleId: oid('Vehicle'), routeId: oid('TransportRoute'), staffId: oid('TransportStaff'),
  paidTo: String, reference: String, note: String,
}, [[{ schoolId: 1, date: -1 }]]);

export const SpecialTrip = tenantModel('SpecialTrip', {
  title: { type: String, required: true }, type: { type: String, enum: ['EXCURSION', 'EVENT', 'SPORTS', 'EXAM', 'EXTRA_CLASS', 'OTHER'], default: 'EVENT' },
  date: { type: Date, required: true }, startTime: String, returnTime: String, destination: String,
  vehicleId: oid('Vehicle', { required: true }), driverStaffId: oid('TransportStaff'), attendantStaffId: oid('TransportStaff'),
  routeId: oid('TransportRoute'), studentIds: [oid('Student')], classIds: [oid('ClassRoom')], expectedStudents: Number,
  status: { type: String, enum: ['SCHEDULED', 'STARTED', 'COMPLETED', 'CANCELLED'], default: 'SCHEDULED' },
  startedAt: Date, endedAt: Date, startOdometer: Number, endOdometer: Number, notes: String,
}, [[{ schoolId: 1, date: -1 }]]);

// RFID / NFC card on a student's ID card (QR uses the signed ID-card code, no card row needed)
export const TransportCard = tenantModel('TransportCard', {
  studentId: oid('Student', { required: true }), uid: { type: String, required: true, trim: true, uppercase: true },
  tech: { type: String, enum: ['RFID', 'NFC'], default: 'RFID' }, status: { type: String, enum: ['ACTIVE', 'LOST', 'BLOCKED'], default: 'ACTIVE' },
}, [[{ schoolId: 1, uid: 1 }, { unique: true }]]);

export const BoardingScan = tenantModel('BoardingScan', {
  tripId: oid('TransportTrip'), routeId: oid('TransportRoute'), vehicleId: oid('Vehicle'), studentId: oid('Student'), studentName: String,
  method: { type: String, enum: ['QR', 'RFID', 'NFC', 'MANUAL'], required: true }, action: String,
  result: { type: String, enum: ['OK', 'ALREADY', 'NOT_ON_ROUTE', 'UNKNOWN_CARD', 'NO_TRIP'], required: true },
  at: { type: Date, default: Date.now }, by: oid('User'), deviceId: String, lat: Number, lng: Number,
}, [[{ schoolId: 1, at: -1 }], [{ schoolId: 1, studentId: 1, at: -1 }]]);

export const INCIDENT_TYPES = ['SOS', 'BREAKDOWN', 'ACCIDENT', 'MEDICAL', 'DELAY', 'MISCONDUCT', 'OTHER'];
export const TransportIncident = tenantModel('TransportIncident', {
  type: { type: String, enum: INCIDENT_TYPES, required: true }, severity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'HIGH' },
  status: { type: String, enum: ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'], default: 'OPEN' },
  tripId: oid('TransportTrip'), routeId: oid('TransportRoute'), vehicleId: oid('Vehicle'), studentId: oid('Student'),
  reportedBy: oid('User'), reporterRole: String, reporterName: String, lat: Number, lng: Number, description: String,
  replacementVehicleId: oid('Vehicle'), parentsNotified: { type: Boolean, default: false }, resolvedAt: Date,
  timeline: [{ at: { type: Date, default: Date.now }, by: oid('User'), byName: String, action: String, note: String, _id: false }],
}, [[{ schoolId: 1, status: 1, createdAt: -1 }]]);

export const TransportRequest = tenantModel('TransportRequest', {
  studentId: oid('Student', { required: true }), requestedBy: oid('User'), requesterName: String,
  type: { type: String, enum: ['NEW', 'CHANGE_STOP', 'CHANGE_ROUTE', 'STOP_SERVICE', 'TEMPORARY'], required: true },
  routeId: oid('TransportRoute'), pickupStop: String, dropStop: String, fromDate: Date, toDate: Date, reason: String,
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'], default: 'PENDING' },
  decidedBy: oid('User'), decidedAt: Date, decisionNote: String,
}, [[{ schoolId: 1, status: 1, createdAt: -1 }]]);

export const LogisticsAlert = tenantModel('LogisticsAlert', {
  type: { type: String, enum: ['OVERSPEED', 'ROUTE_DEVIATION', 'GEOFENCE', 'DOC_EXPIRY', 'SERVICE_DUE', 'FUEL_ABNORMAL', 'GPS_OFFLINE'], required: true },
  tripId: oid('TransportTrip'), routeId: oid('TransportRoute'), vehicleId: oid('Vehicle'), staffId: oid('TransportStaff'),
  message: String, value: Number, lat: Number, lng: Number, at: { type: Date, default: Date.now },
  key: String,   // de-duplication key (one alert per trip/type window, per document per day …)
  acknowledged: { type: Boolean, default: false }, ackBy: oid('User'), ackAt: Date,
}, [[{ schoolId: 1, key: 1 }, { unique: true, sparse: true }], [{ schoolId: 1, at: -1 }]]);

const settingsSchema = new mongoose.Schema({
  schoolId: oid('School', { required: true, unique: true }),
  speedLimitKmh: { type: Number, default: 50 }, deviationMeters: { type: Number, default: 400 },
  expiryAlertDays: { type: Number, default: 30 }, serviceAlertDays: { type: Number, default: 7 }, fuelAlertPct: { type: Number, default: 25 },
  boarding: { qr: { type: Boolean, default: true }, rfid: { type: Boolean, default: false }, nfc: { type: Boolean, default: false } },
  gpsSource: { type: String, enum: ['PHONE', 'DEVICE', 'BOTH'], default: 'PHONE' },
  deviceKeyHash: { type: String, select: false }, deviceKeyHint: String,   // hardware GPS / RFID readers send this key
  autoNotifyParentsOnBreakdown: { type: Boolean, default: true },
  transportDeskPhone: String,
  emergencyContacts: [{ name: String, role: String, phone: String, _id: false }],
  updatedBy: oid('User'),
}, { timestamps: true });
export const LogisticsSettings = mongoose.model('LogisticsSettings', settingsSchema);

const auditSchema = new mongoose.Schema({
  schoolId: oid('School', { required: true, index: true }), userId: oid('User'), userName: String, role: String,
  action: { type: String, required: true }, entity: String, entityId: String, summary: String, at: { type: Date, default: Date.now },
});
auditSchema.index({ schoolId: 1, at: -1 });
export const LogisticsAudit = mongoose.model('LogisticsAudit', auditSchema);
