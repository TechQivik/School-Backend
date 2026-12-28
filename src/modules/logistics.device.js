// Hardware integrations for Transport Logistics (no login; each school has its own device key, Logistics → Settings):
//   POST /api/v1/logistics-device/:schoolId/gps   { deviceId, points: [{ lat, lng, speed (m/s), at }] }   GPS tracker in the bus
//   POST /api/v1/logistics-device/:schoolId/rfid  { readerId, uid, lat?, lng? }                            RFID / NFC reader at the bus door
// Header: X-Device-Key: <key>. The tracker's deviceId / reader's readerId must be saved on the vehicle.
import crypto from 'crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import School from '../models/School.js';
import Subscription from '../models/Subscription.js';
import { TransportRoute, TransportTrip } from '../models/ops.models.js';
import { LogisticsSettings, Vehicle } from '../models/logistics.models.js';
import { pushAfterChanges } from '../utils/push.js';
import * as TRK from './transport.controller.js';
import { boardStudent } from './logistics.controller.js';

const r = Router();
const fail = (res, code, message) => res.status(code).json({ success: false, message });

async function deviceAuth(req, res, next) {
  try {
    const { schoolId } = req.params;
    if (!mongoose.isValidObjectId(schoolId)) return fail(res, 404, 'Not found.');
    const key = String(req.get('x-device-key') || '');
    const s = await LogisticsSettings.findOne({ schoolId }).select('+deviceKeyHash gpsSource boarding').lean();
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    if (!key || !s?.deviceKeyHash || hash.length !== s.deviceKeyHash.length || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(s.deviceKeyHash))) return fail(res, 401, 'Invalid device key.');
    const [school, sub] = await Promise.all([School.findById(schoolId).select('status').lean(), Subscription.findOne({ schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } }).select('modules').lean()]);
    if (school?.status !== 'ACTIVE' || !sub?.modules?.includes('LOGISTICS') || !sub.modules.includes('TRANSPORT')) return fail(res, 403, 'Transport Logistics is not active for this school.');
    req.device = { schoolId, settings: s };
    req.user = { _id: null, role: 'DEVICE', schoolId: new mongoose.Types.ObjectId(schoolId), name: 'Device' };
    next();
  } catch (e) { next(e); }
}
async function activeTripOf(schoolId, vehicle) {
  const route = await TransportRoute.findOne({ schoolId, vehicleId: vehicle._id }).lean();
  const trip = route ? await TransportTrip.findOne({ schoolId, routeId: route._id, status: 'ACTIVE' }) : null;
  return { route, trip };
}

r.post('/:schoolId/gps', deviceAuth, async (req, res, next) => {
  try {
    if (req.device.settings.gpsSource === 'PHONE') return fail(res, 409, 'GPS source is set to the driver\'s phone. Change it in Logistics → Settings.');
    const deviceId = String(req.body?.deviceId || '').trim();
    const vehicle = deviceId ? await Vehicle.findOne({ schoolId: req.device.schoolId, gpsDeviceId: deviceId }).lean() : null;
    if (!vehicle) return fail(res, 404, 'Unknown GPS device. Save its id on the vehicle.');
    const points = (Array.isArray(req.body?.points) ? req.body.points : [req.body]).slice(-200);
    const last = points.filter((p) => Number.isFinite(+p?.lat) && Number.isFinite(+p?.lng)).at(-1);
    if (last) await Vehicle.updateOne({ _id: vehicle._id }, { $set: { lastLocation: { lat: +last.lat, lng: +last.lng, speed: last.speed == null ? null : +last.speed, at: last.at ? new Date(last.at) : new Date() } } });
    const { trip } = await activeTripOf(req.device.schoolId, vehicle);
    if (!trip) return res.json({ success: true, data: { accepted: last ? 1 : 0, trip: null } });
    // the same handler the driver's phone uses: ETA, stop arrival alerts, reached school, safety checks
    req.params = { id: String(trip._id) }; req.body = { points }; req.logisticsDevice = true;
    req.tenant = { modules: new Set(['TRANSPORT', 'LOGISTICS']) };
    return TRK.addLocations(req, res, next);
  } catch (e) { next(e); }
});

r.post('/:schoolId/rfid', deviceAuth, async (req, res, next) => {
  try {
    const readerId = String(req.body?.readerId || '').trim(), uid = String(req.body?.uid || '').trim();
    if (!uid) return fail(res, 400, 'uid is required.');
    const vehicle = readerId ? await Vehicle.findOne({ schoolId: req.device.schoolId, rfidReaderId: readerId }).lean() : null;
    if (!vehicle) return fail(res, 404, 'Unknown reader. Save its id on the vehicle.');
    const method = req.body?.tech === 'NFC' ? 'NFC' : 'RFID';
    if (!req.device.settings.boarding?.[method.toLowerCase()]) return fail(res, 409, `${method} boarding is switched off in Logistics → Settings.`);
    const { trip } = await activeTripOf(req.device.schoolId, vehicle);
    const out = await boardStudent({ schoolId: req.device.schoolId, branchId: vehicle.branchId, trip, method, code: uid, user: null, deviceId: readerId,
      lat: Number.isFinite(+req.body?.lat) ? +req.body.lat : null, lng: Number.isFinite(+req.body?.lng) ? +req.body.lng : null });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, message: out.message, data: out });
  } catch (e) { next(e); }
});

export default r;
export const deviceMiddleware = pushAfterChanges;
