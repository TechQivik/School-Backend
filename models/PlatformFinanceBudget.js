import mongoose from 'mongoose';

const platformFinanceBudgetSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  categoryKey: { type: String, required: true, trim: true, lowercase: true },
  period: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
  amount: { type: Number, required: true, min: 0.01 },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  isDeleted: { type: Boolean, default: false, index: true },
}, { timestamps: true });

platformFinanceBudgetSchema.index(
  { period: 1, categoryKey: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
export default mongoose.model('PlatformFinanceBudget', platformFinanceBudgetSchema);
