import mongoose from 'mongoose';

const recurringEntrySchema = new mongoose.Schema({
  type: { type: String, enum: ['INCOME', 'EXPENSE'], required: true },
  title: { type: String, required: true, trim: true, maxlength: 150 },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  amount: { type: Number, required: true, min: 0.01 },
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
}, { _id: false });

const platformFinanceRecurringSchema = new mongoose.Schema({
  entry: { type: recurringEntrySchema, required: true },
  frequency: { type: String, enum: ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'], required: true },
  nextDueDate: { type: Date, required: true, index: true },
  anchorDay: { type: Number, required: true, min: 1, max: 31 },
  endDate: { type: Date, default: null },
  isActive: { type: Boolean, default: true, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  createdByName: { type: String, required: true, trim: true, maxlength: 100 },
  createdByEmail: { type: String, required: true, trim: true, maxlength: 254 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  lastGeneratedAt: { type: Date, default: null },
}, { timestamps: true });

platformFinanceRecurringSchema.index({ isActive: 1, nextDueDate: 1 });
export default mongoose.model('PlatformFinanceRecurring', platformFinanceRecurringSchema);
