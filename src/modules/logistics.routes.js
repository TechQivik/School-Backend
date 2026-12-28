// /api/v1/school/logistics/* — Transport Logistics add-on. Every route needs the TRANSPORT and LOGISTICS modules
// (the Super Admin adds LOGISTICS to the school's plan or switches it on in Module access).
import { Router } from 'express';
import mongoose from 'mongoose';
import { Student } from '../models/academic.models.js';
import { TransportRoute } from '../models/ops.models.js';
import User from '../models/User.js';
import {
  EXPENSE_CATEGORIES, FuelLog, SpecialTrip, STAFF_DOCS, TransportCard, TransportExpense, TransportStaff, Vehicle, VEHICLE_DOCS, VehicleService,
} from '../models/logistics.models.js';
import { authorize } from '../middleware/auth.middleware.js';
import { requireModule } from '../middleware/tenant.middleware.js';
import { crudRouter } from '../utils/crud.js';
import { gate, registerDefaults } from '../utils/permissions.js';
import HttpError from '../utils/httpError.js';
import * as L from './logistics.controller.js';
import * as AN from './logistics.analytics.js';
import { LM, audit, logisticsSettings, raiseAlert } from './logistics.common.js';

const r = Router();
r.use(requireModule('TRANSPORT'), requireModule('LOGISTICS'));
const TM = 'TRANSPORT_MANAGER', T = ['SCHOOL_ADMIN', 'TEACHER'], CREW = ['DRIVER', 'ATTENDANT'], FAMILY = ['PARENT', 'STUDENT'];
const V = gate('view', [...LM, 'TEACHER', ...CREW, ...FAMILY], 'LOGISTICS'), E = gate('edit', LM, 'LOGISTICS');
registerDefaults('LOGISTICS', { readRoles: [...LM, 'TEACHER', 'PARENT'], createRoles: [...LM, 'PARENT'], editRoles: LM, deleteRoles: LM });

const oidOk = (id) => mongoose.isValidObjectId(id);
const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ''));
async function own(Model, id, req, what, extra = {}) {
  if (id === undefined) return undefined;
  if (id === null || id === '') return null;
  const doc = oidOk(id) ? await Model.findOne({ _id: id, schoolId: req.user.schoolId, ...extra }).lean() : null;
  if (!doc) throw new HttpError(400, `Choose a valid ${what}.`);
  return doc;
}
function cleanDocs(list, allowed) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 20) throw new HttpError(400, 'Up to 20 documents.');
  return list.filter((d) => d && (d.type || d.number || d.expiresOn)).map((d) => {
    if (!allowed.includes(d.type)) throw new HttpError(400, `Choose the document type (${allowed.join(', ')}).`);
    const out = { type: d.type, number: String(d.number || '').trim().slice(0, 60), note: String(d.note || '').trim().slice(0, 200) };
    for (const k of ['issuedOn', 'expiresOn']) if (d[k]) { const x = new Date(d[k]); if (isNaN(x)) throw new HttpError(400, `${d.type}: ${k === 'issuedOn' ? 'issue' : 'expiry'} date is not valid.`); out[k] = x; }
    if (out.issuedOn && out.expiresOn && out.expiresOn < out.issuedOn) throw new HttpError(400, `${d.type}: expiry cannot be before the issue date.`);
    if (['INSURANCE', 'PERMIT', 'FITNESS', 'POLLUTION', 'DRIVING_LICENCE'].includes(d.type) && !out.expiresOn) throw new HttpError(400, `${d.type.replace('_', ' ')}: enter the expiry date.`);
    return out;
  });
}
const phoneOk = (p) => /^[+\d][\d\s-]{6,16}$/.test(String(p || '').trim());
const withAudit = (entity, name) => ({
  afterCreate: async (req, doc) => audit(req, 'CREATE', entity, doc._id, name(doc)),
  afterUpdate: async (req, doc) => audit(req, 'UPDATE', entity, doc._id, name(doc)),
  afterDelete: async (req, doc) => audit(req, 'DELETE', entity, doc._id, name(doc)),
});
const opts = (extra) => ({ moduleKey: 'LOGISTICS', readRoles: LM, writeRoles: LM, deleteRoles: LM, ...extra });

// ----------------------------------------------------------------------------------------------- vehicles
async function vehicleCheck(req, data, existing = {}) {
  if (data.regNo !== undefined) { data.regNo = String(data.regNo || '').toUpperCase().replace(/\s+/g, ' ').trim(); if (!/^[A-Z0-9][A-Z0-9 -]{3,14}$/.test(data.regNo)) throw new HttpError(400, 'Enter the registration number, e.g. TN 38 AB 1234.'); }
  const cap = data.capacity ?? existing.capacity;
  if (data.capacity !== undefined && (!Number.isInteger(+data.capacity) || +data.capacity < 1 || +data.capacity > 120)) throw new HttpError(400, 'Seating capacity must be 1 to 120.');
  if (!cap) throw new HttpError(400, 'Enter the seating capacity.');
  if (data.year !== undefined && data.year !== null && data.year !== '' && (+data.year < 1980 || +data.year > new Date().getFullYear() + 1)) throw new HttpError(400, 'Enter a valid model year.');
  if (data.expectedKmpl !== undefined && data.expectedKmpl !== '' && data.expectedKmpl !== null && !(+data.expectedKmpl > 0 && +data.expectedKmpl < 60)) throw new HttpError(400, 'Expected mileage must be between 0 and 60 km/l.');
  const docs = cleanDocs(data.documents, VEHICLE_DOCS); if (docs !== undefined) data.documents = docs;
  for (const k of ['gpsDeviceId', 'rfidReaderId']) if (data[k]) {
    data[k] = String(data[k]).trim();
    if (await Vehicle.exists({ schoolId: req.user.schoolId, [k]: data[k], _id: { $ne: existing._id || null } })) throw new HttpError(409, `This ${k === 'gpsDeviceId' ? 'GPS device' : 'RFID reader'} is already on another vehicle.`);
  }
  if (data.regNo && await Vehicle.exists({ schoolId: req.user.schoolId, regNo: data.regNo, _id: { $ne: existing._id || null } })) throw new HttpError(409, `${data.regNo} is already added.`);
  return data;
}
r.use('/vehicles', crudRouter({ Model: Vehicle, path: 'logistics-vehicles', searchFields: ['regNo', 'make', 'model'],
  fields: ['branchId', 'regNo', 'type', 'make', 'model', 'year', 'color', 'capacity', 'fuelType', 'ownership', 'vendorName', 'status', 'odometerKm', 'expectedKmpl', 'gpsDeviceId', 'rfidReaderId', 'documents', 'notes'],
  ...opts({ readRoles: [...LM, 'TEACHER'], beforeCreate: async (req, data) => ({ data: await vehicleCheck(req, data) }), beforeUpdate: (req, data, existing) => vehicleCheck(req, data, existing),
    beforeDelete: async (req, doc) => { const route = await TransportRoute.findOne({ schoolId: req.user.schoolId, vehicleId: doc._id }).select('name').lean(); if (route) throw new HttpError(409, `${doc.regNo} is on route ${route.name}. Change the route's vehicle first, or set the vehicle Inactive.`); },
    decorateItems: async (req, items) => { const routes = await TransportRoute.find({ schoolId: req.user.schoolId, vehicleId: { $in: items.map((i) => i._id) } }).select('name vehicleId').lean();
      const soon = Date.now() + 30 * 864e5;
      return items.map((i) => ({ ...i, routes: routes.filter((x) => String(x.vehicleId) === String(i._id)).map((x) => x.name).join(', '),
        nextExpiry: (i.documents || []).filter((d) => d.expiresOn).sort((a, b) => new Date(a.expiresOn) - new Date(b.expiresOn))[0] || null,
        expiringDocs: (i.documents || []).filter((d) => d.expiresOn && new Date(d.expiresOn) < soon).length })); },
    ...withAudit('Vehicle', (d) => d.regNo) }) }));

// ----------------------------------------------------------------------------------------------- drivers & attendants
async function staffCheck(req, data, existing = {}) {
  const m = { ...existing, ...data };
  if (data.kind !== undefined && !['DRIVER', 'ATTENDANT'].includes(data.kind)) throw new HttpError(400, 'Choose Driver or Attendant.');
  if (data.name !== undefined && String(data.name).trim().length < 2) throw new HttpError(400, 'Enter the name.');
  for (const k of ['phone', 'altPhone', 'emergencyPhone']) if (data[k] && !phoneOk(data[k])) throw new HttpError(400, `Enter a valid ${k === 'phone' ? 'phone' : k === 'altPhone' ? 'alternate phone' : 'emergency phone'} number.`);
  if (!m.phone) throw new HttpError(400, 'Enter the phone number.');
  if (m.kind === 'DRIVER' && (!m.licenceNo || !m.licenceExpiry)) throw new HttpError(400, 'Enter the driving licence number and its expiry date.');
  if (data.licenceExpiry && isNaN(new Date(data.licenceExpiry))) throw new HttpError(400, 'Licence expiry date is not valid.');
  if (data.monthlySalary !== undefined && data.monthlySalary !== '' && data.monthlySalary !== null && !(+data.monthlySalary >= 0)) throw new HttpError(400, 'Enter a valid salary.');
  const docs = cleanDocs(data.documents, STAFF_DOCS); if (docs !== undefined) data.documents = docs;
  if (data.userId !== undefined) {
    const u = await own(User, data.userId, req, `${m.kind === 'DRIVER' ? 'driver' : 'attendant'} login`, { role: m.kind });
    data.userId = u ? u._id : null;
    if (u && await TransportStaff.exists({ schoolId: req.user.schoolId, userId: u._id, _id: { $ne: existing._id || null } })) throw new HttpError(409, 'This login is already linked to another person.');
  }
  if (data.routeId !== undefined) data.routeId = (await own(TransportRoute, data.routeId, req, 'route'))?._id ?? null;
  if (data.vehicleId !== undefined) data.vehicleId = (await own(Vehicle, data.vehicleId, req, 'vehicle'))?._id ?? null;
  return data;
}
/** Keeps the route in step: the driver's / attendant's login and the driver's name and phone shown to parents. */
async function syncRoute(req, doc) {
  if (!doc.routeId || doc.status !== 'ACTIVE') return;
  const set = doc.kind === 'DRIVER' ? { driverName: doc.name, driverPhone: doc.phone, ...(doc.userId ? { driverUserId: doc.userId } : {}) } : (doc.userId ? { attendantUserId: doc.userId } : {});
  if (doc.vehicleId) { const v = await Vehicle.findById(doc.vehicleId).select('regNo').lean(); if (v) Object.assign(set, { vehicleId: doc.vehicleId, vehicleNo: v.regNo }); }
  if (Object.keys(set).length) await TransportRoute.updateOne({ _id: doc.routeId, schoolId: req.user.schoolId }, { $set: set });
}
r.use('/staff', crudRouter({ Model: TransportStaff, path: 'logistics-staff', searchFields: ['name', 'phone', 'licenceNo'],
  fields: ['branchId', 'kind', 'name', 'phone', 'altPhone', 'address', 'userId', 'licenceNo', 'licenceType', 'licenceExpiry', 'badgeNo', 'experienceYears', 'verification', 'verifiedOn', 'emergencyName', 'emergencyPhone', 'bloodGroup', 'monthlySalary', 'joinedOn', 'routeId', 'vehicleId', 'shift', 'status', 'documents'],
  ...opts({ beforeCreate: async (req, data) => ({ data: await staffCheck(req, data) }), beforeUpdate: (req, data, existing) => staffCheck(req, data, existing),
    afterCreate: async (req, doc) => { await syncRoute(req, doc); await audit(req, 'CREATE', 'TransportStaff', doc._id, `${doc.kind} ${doc.name}`); },
    afterUpdate: async (req, doc) => { await syncRoute(req, doc); await audit(req, 'UPDATE', 'TransportStaff', doc._id, `${doc.kind} ${doc.name}`); },
    afterDelete: async (req, doc) => audit(req, 'DELETE', 'TransportStaff', doc._id, doc.name),
    decorateItems: async (req, items) => { const routes = await TransportRoute.find({ _id: { $in: items.map((i) => i.routeId).filter(Boolean) } }).select('name').lean();
      return items.map((i) => ({ ...i, routeName: routes.find((x) => String(x._id) === String(i.routeId))?.name || '', licenceExpired: !!(i.licenceExpiry && new Date(i.licenceExpiry) < new Date()) })); } }) }));

// ----------------------------------------------------------------------------------------------- fuel
async function fuelCheck(req, data, existing = {}) {
  const m = { ...existing, ...data };
  const v = await own(Vehicle, m.vehicleId, req, 'vehicle'); if (!v) throw new HttpError(400, 'Choose the vehicle.');
  if (!(+m.litres > 0 && +m.litres <= 600)) throw new HttpError(400, 'Litres must be between 0.1 and 600.');
  if (!(+m.odometerKm >= 0)) throw new HttpError(400, 'Enter the odometer reading (km).');
  if (m.pricePerLitre && !(+m.pricePerLitre > 0)) throw new HttpError(400, 'Enter a valid price per litre.');
  if (data.amount === undefined && !existing.amount && m.pricePerLitre) data.amount = Math.round(+m.litres * +m.pricePerLitre * 100) / 100;
  if (!(+(data.amount ?? existing.amount) >= 0)) throw new HttpError(400, 'Enter the amount.');
  const date = new Date(m.date || Date.now()); if (isNaN(date) || date > new Date(Date.now() + 864e5)) throw new HttpError(400, 'Choose a valid fill date (not in the future).');
  data.date = date;
  // an earlier fill with a higher reading means this odometer is wrong
  const prev = await FuelLog.findOne({ schoolId: req.user.schoolId, vehicleId: v._id, _id: { $ne: existing._id || null }, date: { $lte: date }, odometerKm: { $gt: +m.odometerKm } }).sort({ odometerKm: -1 }).lean();
  if (prev) throw new HttpError(400, `Odometer ${m.odometerKm} km is less than the last fill (${prev.odometerKm} km on ${new Date(prev.date).toISOString().slice(0, 10)}).`);
  // mileage since the previous full-tank fill: km run / litres filled after it (this fill included)
  data.kmpl = null; data.abnormal = false;
  if (m.fullTank !== false) {
    const fulls = await FuelLog.find({ schoolId: req.user.schoolId, vehicleId: v._id, _id: { $ne: existing._id || null }, fullTank: true, odometerKm: { $lt: +m.odometerKm }, date: { $lte: date } }).select('odometerKm').lean();
    const lastFull = fulls.sort((a, b) => b.odometerKm - a.odometerKm)[0];
    if (lastFull) {
      const between = await FuelLog.find({ schoolId: req.user.schoolId, vehicleId: v._id, _id: { $ne: existing._id || null }, odometerKm: { $gt: lastFull.odometerKm, $lt: +m.odometerKm } }).select('litres').lean();
      const litres = +m.litres + between.reduce((a, x) => a + x.litres, 0), km = +m.odometerKm - lastFull.odometerKm;
      if (litres > 0 && km > 0) {
        data.kmpl = Math.round((km / litres) * 100) / 100;
        const hist = (await FuelLog.find({ schoolId: req.user.schoolId, vehicleId: v._id, kmpl: { $gt: 0 }, _id: { $ne: existing._id || null } }).sort({ date: -1 }).limit(6).select('kmpl').lean()).map((x) => x.kmpl);
        const expected = v.expectedKmpl || (hist.length >= 2 ? hist.reduce((a, x) => a + x, 0) / hist.length : null);
        const st = await logisticsSettings(req.user.schoolId);
        if (expected && data.kmpl < expected * (1 - st.fuelAlertPct / 100)) data.abnormal = true;
        data._expected = expected;
      }
    }
  }
  return data;
}
async function fuelAfter(req, doc, expected) {
  await Vehicle.updateOne({ _id: doc.vehicleId, schoolId: req.user.schoolId, odometerKm: { $lt: doc.odometerKm } }, { $set: { odometerKm: doc.odometerKm } });
  if (doc.abnormal) {
    const v = await Vehicle.findById(doc.vehicleId).select('regNo').lean();
    await raiseAlert(req.user.schoolId, doc.branchId, { type: 'FUEL_ABNORMAL', vehicleId: doc.vehicleId, value: doc.kmpl, message: `${v?.regNo}: ${doc.kmpl} km/l${expected ? ` (usual ${Math.round(expected * 10) / 10})` : ''} on ${new Date(doc.date).toISOString().slice(0, 10)}`, key: `fuel:${doc._id}` },
      { notifyText: [`⛽ Unusual fuel use: ${v?.regNo}`, `Mileage ${doc.kmpl} km/l${expected ? `, usually ${Math.round(expected * 10) / 10} km/l` : ''}. Check the bill, odometer and vehicle.`] });
  }
}
r.use('/fuel', crudRouter({ Model: FuelLog, path: 'logistics-fuel', searchFields: ['station', 'billNo'],
  fields: ['branchId', 'vehicleId', 'date', 'litres', 'pricePerLitre', 'amount', 'odometerKm', 'fullTank', 'station', 'billNo', 'note'],
  ...opts({ beforeCreate: async (req, data) => { const d = await fuelCheck(req, data); req._fuelExpected = d._expected; delete d._expected; return { data: d }; },
    beforeUpdate: async (req, data, existing) => { const d = await fuelCheck(req, data, existing); req._fuelExpected = d._expected; delete d._expected; return d; },
    afterCreate: async (req, doc) => { await fuelAfter(req, doc, req._fuelExpected); await audit(req, 'CREATE', 'FuelLog', doc._id, `${doc.litres} L ₹${doc.amount}`); },
    afterUpdate: async (req, doc) => { await fuelAfter(req, doc, req._fuelExpected); await audit(req, 'UPDATE', 'FuelLog', doc._id, `${doc.litres} L ₹${doc.amount}`); },
    afterDelete: async (req, doc) => audit(req, 'DELETE', 'FuelLog', doc._id, `${doc.litres} L`),
    decorateItems: async (req, items) => { const vs = await Vehicle.find({ _id: { $in: items.map((i) => i.vehicleId) } }).select('regNo').lean(); return items.map((i) => ({ ...i, vehicle: vs.find((v) => String(v._id) === String(i.vehicleId))?.regNo || '' })); } }) }));

// ----------------------------------------------------------------------------------------------- maintenance
async function serviceCheck(req, data, existing = {}) {
  const m = { ...existing, ...data };
  if (!(await own(Vehicle, m.vehicleId, req, 'vehicle'))) throw new HttpError(400, 'Choose the vehicle.');
  for (const k of ['date', 'nextDueDate']) if (data[k]) { const d = new Date(data[k]); if (isNaN(d)) throw new HttpError(400, 'Date is not valid.'); data[k] = d; }
  if (!m.date) throw new HttpError(400, 'Choose the date.');
  if (m.nextDueDate && new Date(m.nextDueDate) <= new Date(m.date)) throw new HttpError(400, 'Next due date must be after the service date.');
  if (data.cost !== undefined && data.cost !== '' && !(+data.cost >= 0)) throw new HttpError(400, 'Enter a valid cost.');
  if (m.status === 'DONE' && m.nextDueKm && m.odometerKm && +m.nextDueKm <= +m.odometerKm) throw new HttpError(400, 'Next due km must be more than the odometer reading.');
  return data;
}
async function serviceAfter(req, doc) {
  const set = {};
  if (doc.status === 'IN_PROGRESS') set.status = 'MAINTENANCE';
  if (doc.status === 'DONE') set.status = 'AVAILABLE';
  if (Object.keys(set).length) await Vehicle.updateOne({ _id: doc.vehicleId, schoolId: req.user.schoolId, status: { $in: ['AVAILABLE', 'MAINTENANCE', 'BREAKDOWN'] } }, { $set: set });
  if (doc.odometerKm) await Vehicle.updateOne({ _id: doc.vehicleId, schoolId: req.user.schoolId, odometerKm: { $lt: doc.odometerKm } }, { $set: { odometerKm: doc.odometerKm } });
  // insurance / permit / fitness renewed: move the vehicle document's expiry to the next due date
  const docType = { INSURANCE_RENEWAL: 'INSURANCE', PERMIT_RENEWAL: 'PERMIT', FITNESS_RENEWAL: 'FITNESS' }[doc.type];
  if (doc.status === 'DONE' && docType && doc.nextDueDate) {
    const v = await Vehicle.findById(doc.vehicleId);
    if (v) { const d = (v.documents || []).find((x) => x.type === docType); if (d) { d.expiresOn = doc.nextDueDate; d.issuedOn = doc.date; } else v.documents.push({ type: docType, issuedOn: doc.date, expiresOn: doc.nextDueDate, number: doc.invoiceNo || '' }); await v.save(); }
  }
}
r.use('/services', crudRouter({ Model: VehicleService, path: 'logistics-services', searchFields: ['vendor', 'description', 'invoiceNo'],
  fields: ['branchId', 'vehicleId', 'type', 'status', 'date', 'odometerKm', 'cost', 'vendor', 'description', 'nextDueDate', 'nextDueKm', 'invoiceNo'],
  ...opts({ beforeCreate: async (req, data) => ({ data: await serviceCheck(req, data) }), beforeUpdate: (req, data, existing) => serviceCheck(req, data, existing),
    afterCreate: async (req, doc) => { await serviceAfter(req, doc); await audit(req, 'CREATE', 'VehicleService', doc._id, `${doc.type} ${doc.status}`); },
    afterUpdate: async (req, doc) => { await serviceAfter(req, doc); await audit(req, 'UPDATE', 'VehicleService', doc._id, `${doc.type} ${doc.status}`); },
    afterDelete: async (req, doc) => audit(req, 'DELETE', 'VehicleService', doc._id, doc.type),
    decorateItems: async (req, items) => { const vs = await Vehicle.find({ _id: { $in: items.map((i) => i.vehicleId) } }).select('regNo').lean(); return items.map((i) => ({ ...i, vehicle: vs.find((v) => String(v._id) === String(i.vehicleId))?.regNo || '' })); } }) }));

// ----------------------------------------------------------------------------------------------- expenses
async function expenseCheck(req, data, existing = {}) {
  const m = { ...existing, ...data };
  if (!EXPENSE_CATEGORIES.includes(m.category)) throw new HttpError(400, 'Choose the category.');
  if (m.category === 'FUEL') throw new HttpError(400, 'Add fuel in Logistics → Fuel log (it is counted in the expense report automatically).');
  if (!(+m.amount > 0)) throw new HttpError(400, 'Enter the amount.');
  if (data.date) { const d = new Date(data.date); if (isNaN(d)) throw new HttpError(400, 'Date is not valid.'); data.date = d; }
  if (!m.date) throw new HttpError(400, 'Choose the date.');
  if (data.vehicleId !== undefined) data.vehicleId = (await own(Vehicle, data.vehicleId, req, 'vehicle'))?._id ?? null;
  if (data.routeId !== undefined) data.routeId = (await own(TransportRoute, data.routeId, req, 'route'))?._id ?? null;
  if (data.staffId !== undefined) data.staffId = (await own(TransportStaff, data.staffId, req, 'driver / attendant'))?._id ?? null;
  if (m.category === 'SALARY' && !(data.staffId ?? existing.staffId)) throw new HttpError(400, 'Choose whose salary this is.');
  return data;
}
r.use('/expenses', crudRouter({ Model: TransportExpense, path: 'logistics-expenses', searchFields: ['paidTo', 'note', 'reference'],
  fields: ['branchId', 'category', 'amount', 'date', 'vehicleId', 'routeId', 'staffId', 'paidTo', 'reference', 'note'],
  ...opts({ beforeCreate: async (req, data) => ({ data: await expenseCheck(req, data) }), beforeUpdate: (req, data, existing) => expenseCheck(req, data, existing),
    ...withAudit('TransportExpense', (d) => `${d.category} ₹${d.amount}`) }) }));
// all active drivers' / attendants' monthly salary as SALARY expenses (once per person per month)
r.post('/expenses/salaries', authorize(...LM), E, async (req, res, next) => { try {
  const month = String(req.body?.month || ''); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Choose the month (YYYY-MM).');
  const staff = await TransportStaff.find({ schoolId: req.user.schoolId, status: 'ACTIVE', monthlySalary: { $gt: 0 }, ...(req.user.branchId && req.user.role !== 'SCHOOL_ADMIN' ? { branchId: req.user.branchId } : {}) }).lean();
  let added = 0;
  for (const s of staff) {
    const ref = `SAL-${month}-${s._id}`;
    if (await TransportExpense.exists({ schoolId: req.user.schoolId, reference: ref })) continue;
    await TransportExpense.create({ schoolId: req.user.schoolId, branchId: s.branchId, createdBy: req.user._id, category: 'SALARY', amount: s.monthlySalary, date: new Date(`${month}-28T12:00:00+05:30`), staffId: s._id, vehicleId: s.vehicleId, routeId: s.routeId, paidTo: s.name, reference: ref, note: `${s.kind === 'DRIVER' ? 'Driver' : 'Attendant'} salary ${month}` });
    added++;
  }
  await audit(req, 'CREATE', 'TransportExpense', null, `Salaries ${month}: ${added}`);
  res.json({ success: true, message: added ? `Added ${added} salary expense(s) for ${month}.` : `Salaries for ${month} are already added.` });
} catch (e) { next(e); } });

// ----------------------------------------------------------------------------------------------- special trips
async function tripCheck(req, data, existing = {}) {
  const m = { ...existing, ...data };
  if (data.title !== undefined && String(data.title).trim().length < 3) throw new HttpError(400, 'Enter the trip title.');
  if (data.date) { const d = new Date(data.date); if (isNaN(d)) throw new HttpError(400, 'Date is not valid.'); data.date = d; }
  for (const k of ['startTime', 'returnTime']) if (data[k] && !isTime(data[k])) throw new HttpError(400, 'Times must look like 08:30.');
  if (m.startTime && m.returnTime && m.returnTime <= m.startTime) throw new HttpError(400, 'Return time must be after the start time.');
  const v = await own(Vehicle, m.vehicleId, req, 'vehicle'); if (!v) throw new HttpError(400, 'Choose the vehicle.');
  if (['MAINTENANCE', 'BREAKDOWN', 'INACTIVE'].includes(v.status) && (data.vehicleId || !existing._id)) throw new HttpError(400, `${v.regNo} is not available (${v.status.toLowerCase()}).`);
  if (data.driverStaffId !== undefined) data.driverStaffId = (await own(TransportStaff, data.driverStaffId, req, 'driver', { kind: 'DRIVER' }))?._id ?? null;
  if (data.attendantStaffId !== undefined) data.attendantStaffId = (await own(TransportStaff, data.attendantStaffId, req, 'attendant', { kind: 'ATTENDANT' }))?._id ?? null;
  if (data.routeId !== undefined) data.routeId = (await own(TransportRoute, data.routeId, req, 'route'))?._id ?? null;
  if (data.studentIds !== undefined) {
    const ids = (Array.isArray(data.studentIds) ? data.studentIds : []).filter(oidOk);
    data.studentIds = (await Student.find({ _id: { $in: ids }, schoolId: req.user.schoolId }).select('_id').lean()).map((s) => s._id);
  }
  if (m.date && m.status !== 'CANCELLED') {
    const from = new Date(new Date(m.date).toISOString().slice(0, 10)), to = new Date(from.getTime() + 864e5);
    const clash = await SpecialTrip.find({ schoolId: req.user.schoolId, _id: { $ne: existing._id || null }, status: { $nin: ['CANCELLED', 'COMPLETED'] }, date: { $gte: from, $lt: to },
      $or: [{ vehicleId: v._id }, ...(m.driverStaffId ? [{ driverStaffId: m.driverStaffId }] : [])] }).lean();
    const overlap = (a) => !m.startTime || !a.startTime || ((m.startTime < (a.returnTime || '23:59')) && ((m.returnTime || '23:59') > a.startTime));
    const c = clash.find(overlap); if (c) throw new HttpError(409, `Clashes with "${c.title}" (${c.startTime || 'all day'}) – the vehicle or driver is already booked.`);
  }
  const seats = (data.studentIds ?? existing.studentIds ?? []).length || +m.expectedStudents || 0;
  if (seats > v.capacity) throw new HttpError(400, `${v.regNo} has ${v.capacity} seats; this trip has ${seats} students.`);
  // start / complete from the status field
  if (data.status === 'STARTED' && existing.status !== 'STARTED') { data.startedAt = new Date(); if (data.startOdometer === undefined) data.startOdometer = v.odometerKm; }
  if (data.status === 'COMPLETED' && existing.status !== 'COMPLETED') {
    data.endedAt = new Date();
    if (data.endOdometer !== undefined && m.startOdometer != null && +data.endOdometer < +m.startOdometer) throw new HttpError(400, 'End odometer cannot be less than the start odometer.');
  }
  return data;
}
async function tripAfter(req, doc, existing = {}) {
  if (doc.status === 'STARTED' && existing.status !== 'STARTED') await Vehicle.updateOne({ _id: doc.vehicleId, schoolId: req.user.schoolId, status: 'AVAILABLE' }, { $set: { status: 'ON_TRIP' } });
  if (['COMPLETED', 'CANCELLED'].includes(doc.status) && existing.status === 'STARTED') await Vehicle.updateOne({ _id: doc.vehicleId, schoolId: req.user.schoolId, status: 'ON_TRIP' }, { $set: { status: 'AVAILABLE', ...(doc.endOdometer ? { odometerKm: doc.endOdometer } : {}) } });
}
r.use('/special-trips', crudRouter({ Model: SpecialTrip, path: 'logistics-trips', searchFields: ['title', 'destination'],
  fields: ['branchId', 'title', 'type', 'date', 'startTime', 'returnTime', 'destination', 'vehicleId', 'driverStaffId', 'attendantStaffId', 'routeId', 'studentIds', 'classIds', 'expectedStudents', 'status', 'startOdometer', 'endOdometer', 'notes'],
  ...opts({ readRoles: [...LM, 'TEACHER'], beforeCreate: async (req, data) => ({ data: await tripCheck(req, { ...data, status: data.status === 'CANCELLED' ? 'CANCELLED' : 'SCHEDULED' }) }),
    beforeUpdate: (req, data, existing) => tripCheck(req, data, existing),
    afterCreate: async (req, doc) => audit(req, 'CREATE', 'SpecialTrip', doc._id, doc.title),
    afterUpdate: async (req, doc, existing) => { await tripAfter(req, doc, existing); await audit(req, 'UPDATE', 'SpecialTrip', doc._id, `${doc.title} ${doc.status}`); },
    afterDelete: async (req, doc) => audit(req, 'DELETE', 'SpecialTrip', doc._id, doc.title),
    decorateItems: async (req, items) => { const [vs, ss] = await Promise.all([Vehicle.find({ _id: { $in: items.map((i) => i.vehicleId) } }).select('regNo').lean(), TransportStaff.find({ _id: { $in: items.flatMap((i) => [i.driverStaffId, i.attendantStaffId]).filter(Boolean) } }).select('name').lean()]);
      return items.map((i) => ({ ...i, vehicle: vs.find((v) => String(v._id) === String(i.vehicleId))?.regNo || '', driver: ss.find((s) => String(s._id) === String(i.driverStaffId))?.name || '', attendant: ss.find((s) => String(s._id) === String(i.attendantStaffId))?.name || '', students: (i.studentIds || []).length || i.expectedStudents || 0 })); } }) }));

// ----------------------------------------------------------------------------------------------- RFID / NFC cards
async function cardCheck(req, data, existing = {}) {
  if (data.uid !== undefined) { data.uid = String(data.uid || '').trim().toUpperCase(); if (!/^[0-9A-F:\- ]{4,40}$/.test(data.uid)) throw new HttpError(400, 'Card number (UID) must be 4–40 hex characters, e.g. 04A1B2C3.'); }
  if (data.uid && await TransportCard.exists({ schoolId: req.user.schoolId, uid: data.uid, _id: { $ne: existing._id || null } })) throw new HttpError(409, 'This card is already given to another student.');
  const sid = data.studentId ?? existing.studentId; const s = await own(Student, sid, req, 'student'); if (!s) throw new HttpError(400, 'Choose the student.');
  if (data.studentId !== undefined) data.studentId = s._id;
  return data;
}
r.use('/cards', crudRouter({ Model: TransportCard, path: 'logistics-cards', searchFields: ['uid'], fields: ['branchId', 'studentId', 'uid', 'tech', 'status'],
  ...opts({ beforeCreate: async (req, data) => { const d = await cardCheck(req, data); const s = await Student.findById(d.studentId).select('branchId').lean(); return { data: d, branchId: s?.branchId }; }, beforeUpdate: (req, data, existing) => cardCheck(req, data, existing),
    ...withAudit('TransportCard', (d) => d.uid),
    decorateItems: async (req, items) => { const st = await Student.find({ _id: { $in: items.map((i) => i.studentId) } }).select('name admissionNo').lean(); return items.map((i) => ({ ...i, studentName: st.find((s) => String(s._id) === String(i.studentId))?.name || '', admissionNo: st.find((s) => String(s._id) === String(i.studentId))?.admissionNo || '' })); } }) }));

// ----------------------------------------------------------------------------------------------- everything else
r.get('/dashboard', authorize(...LM), V, L.dashboard);
r.get('/settings', authorize(...LM), V, L.getSettings);
r.put('/settings', authorize(...LM), E, L.saveSettings);
r.get('/crew', authorize(...CREW), L.crewHome);
r.post('/boarding/scan', authorize(...CREW, ...LM), L.scanBoarding);
r.get('/boarding', authorize(...LM), V, L.boardingLog);
r.post('/incidents', authorize(...CREW, ...LM, 'TEACHER', ...FAMILY), L.reportIncident);
r.get('/incidents', authorize(...CREW, ...LM, ...FAMILY), L.listIncidents);
r.patch('/incidents/:id', authorize(...LM), E, L.updateIncident);
r.get('/my-transport', authorize(...FAMILY), L.myTransport);
r.post('/requests', authorize(...FAMILY, ...LM), L.createRequest);
r.get('/requests', authorize(...FAMILY, ...LM), L.listRequests);
r.patch('/requests/:id/decision', authorize(...LM), E, L.decideRequest);
r.get('/allocations', authorize(...LM), V, L.allocations);
r.patch('/allocations/:studentId', authorize(...LM), E, L.allocate);
r.get('/students/:studentId/history', authorize(...LM), V, L.studentHistory);
r.get('/duty', authorize(...LM), V, L.dutyList);
r.put('/duty', authorize(...LM), E, L.saveDuty);
r.get('/alerts', authorize(...LM), V, L.listAlerts);
r.patch('/alerts/:id/ack', authorize(...LM), E, L.ackAlert);
r.get('/availability', authorize(...LM), V, L.availability);
r.get('/audit', authorize(...LM), V, L.auditLog);
r.get('/reports', authorize(...LM, 'TEACHER'), V, AN.reportList);
r.get('/reports/:kind', authorize(...LM, 'TEACHER'), V, AN.report);
r.get('/ai/insights', authorize(...LM), V, AN.aiInsights);
r.post('/ai/ask', authorize(...LM), V, AN.aiAsk);
// TRANSPORT_MANAGER is fixed by the routes (not in the User roles screen), so its menus come from these defaults
registerDefaults('TRANSPORT', { readRoles: [TM], createRoles: [TM], editRoles: [TM], deleteRoles: [] });
export default r;
export { T };
