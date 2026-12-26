import { tenantModel, oid } from './_base.js';

// DPDP Act 2023: a parent's consent to how the school uses the family's data (one row per accepted version).
export const Consent = tenantModel('Consent', {
  userId: oid('User', { required: true }), studentIds: [oid('Student')], version: String, purposes: [String],
  acceptedAt: { type: Date, default: Date.now }, withdrawnAt: Date, ip: String, channel: String,
}, [[{ schoolId: 1, userId: 1, acceptedAt: -1 }]]);
// DPDP Act 2023: requests from a parent (copy of data, correction, deletion) and what the school did.
export const DataRequest = tenantModel('DataRequest', {
  userId: oid('User', { required: true }), userName: String, type: { type: String, enum: ['EXPORT', 'CORRECTION', 'DELETION'], required: true },
  details: String, status: { type: String, enum: ['OPEN', 'IN_PROGRESS', 'DONE', 'REJECTED'], default: 'OPEN' }, response: String, closedAt: Date, closedBy: oid('User'),
}, [[{ schoolId: 1, createdAt: -1 }]]);
// WhatsApp messages sent through Meta Cloud API (for the log, the daily limit and the delivery status).
export const WhatsAppLog = tenantModel('WhatsAppLog', {
  to: String, userId: oid('User'), source: String, title: String, status: { type: String, enum: ['SENT', 'FAILED', 'SKIPPED'], default: 'SENT' }, error: String, messageId: String,
}, [[{ schoolId: 1, createdAt: -1 }]]);
