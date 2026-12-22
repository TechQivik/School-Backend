import mongoose from 'mongoose';

const platformFinanceCounterpartySchema = new mongoose.Schema({
  type: { type: String, enum: ['VENDOR', 'CUSTOMER', 'BOTH'], required: true },
  name: { type: String, required: true, trim: true, maxlength: 150 },
  gstin: { type: String, trim: true, uppercase: true, maxlength: 15, default: '' },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  phone: { type: String, trim: true, maxlength: 40, default: '' },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  isDeleted: { type: Boolean, default: false, index: true },
}, { timestamps: true });

platformFinanceCounterpartySchema.index({ isDeleted: 1, name: 1 });
export default mongoose.model('PlatformFinanceCounterparty', platformFinanceCounterpartySchema);
