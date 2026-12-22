import mongoose from 'mongoose';

const actorSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  email: { type: String, required: true },
  role: { type: String, required: true },
}, { _id: false });

const snapshotSchema = new mongoose.Schema({
  type: { type: String, enum: ['INCOME', 'EXPENSE'] },
  title: { type: String },
  category: { type: String },
  amount: { type: Number },
  date: { type: Date },
  paymentMethod: { type: String },
  reference: { type: String },
  description: { type: String },
  counterparty: { type: String },
  counterpartyGstin: { type: String },
  invoiceNumber: { type: String },
  taxRate: { type: Number },
  taxAmount: { type: Number },
  taxType: { type: String },
  settlementAccount: { type: String },
}, { _id: false });

const journalLineSchema = new mongoose.Schema({
  accountCode: { type: String, required: true },
  accountName: { type: String, required: true },
  debit: { type: Number, required: true, min: 0 },
  credit: { type: Number, required: true, min: 0 },
}, { _id: false });

const journalEventSchema = new mongoose.Schema({
  kind: { type: String, enum: ['POST', 'REVERSAL'], required: true },
  occurredAt: { type: Date, required: true },
  date: { type: Date, required: true },
  lines: { type: [journalLineSchema], required: true },
}, { _id: false });

const historySchema = new mongoose.Schema({
  action: { type: String, enum: ['CREATE', 'UPDATE', 'DELETE'], required: true },
  occurredAt: { type: Date, required: true },
  actor: { type: actorSchema, required: true },
  ip: { type: String, default: '' },
  location: {
    city: { type: String, default: '' },
    region: { type: String, default: '' },
    country: { type: String, default: '' },
  },
  userAgent: { type: String, default: '' },
  before: { type: snapshotSchema, default: undefined },
  after: { type: snapshotSchema, default: undefined },
});

const platformFinanceSchema = new mongoose.Schema({
  type: { type: String, enum: ['INCOME', 'EXPENSE'], required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 150 },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  amount: { type: Number, required: true, min: 0.01 },
  date: { type: Date, required: true, index: true },
  paymentMethod: { type: String, trim: true, maxlength: 60, default: '' },
  reference: { type: String, trim: true, maxlength: 100, default: '' },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  counterparty: { type: String, trim: true, maxlength: 150, default: '' },
  counterpartyGstin: { type: String, trim: true, uppercase: true, maxlength: 15, default: '' },
  invoiceNumber: { type: String, trim: true, maxlength: 100, default: '' },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  taxType: { type: String, enum: ['NONE', 'CGST_SGST', 'IGST'], default: 'NONE' },
  settlementAccount: { type: String, enum: ['CASH', 'BANK', 'UPI', 'CARD', 'OTHER'], default: 'BANK' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  isDeleted: { type: Boolean, default: false, index: true },
  history: { type: [historySchema], default: [] },
  journalHistory: { type: [journalEventSchema], default: [] },
  recurringKey: { type: String, default: undefined },
}, { timestamps: true });

platformFinanceSchema.index({ isDeleted: 1, date: -1 });
platformFinanceSchema.index({ isDeleted: 1, type: 1, date: -1 });
platformFinanceSchema.index({ recurringKey: 1 }, { unique: true, sparse: true });
export default mongoose.model('PlatformFinance', platformFinanceSchema);
