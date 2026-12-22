import mongoose from 'mongoose';

const platformFinanceAuditSchema = new mongoose.Schema({
  entityType: { type: String, enum: ['BUDGET', 'RECURRING', 'COUNTERPARTY'], required: true, index: true },
  entityId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  action: { type: String, enum: ['CREATE', 'UPDATE', 'DELETE'], required: true },
  occurredAt: { type: Date, required: true, index: true },
  actor: {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    role: { type: String, required: true },
  },
  ip: { type: String, default: '' },
  location: {
    city: { type: String, default: '' },
    region: { type: String, default: '' },
    country: { type: String, default: '' },
  },
  before: { type: mongoose.Schema.Types.Mixed, default: undefined },
  after: { type: mongoose.Schema.Types.Mixed, default: undefined },
}, { timestamps: true });

platformFinanceAuditSchema.index({ occurredAt: -1 });
export default mongoose.model('PlatformFinanceAudit', platformFinanceAuditSchema);
