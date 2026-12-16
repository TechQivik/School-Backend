import mongoose from 'mongoose';
const subscriptionPlanSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  description: { type: String, default: '' },
  price: { type: Number, required: true, min: 0 },
  billingCycle: { type: String, enum: ['MONTHLY', 'YEARLY'], default: 'YEARLY' },
  maxStudents: { type: Number, default: 500 },
  maxBranches: { type: Number, default: 1 },
  modules: [{ type: String, trim: true }],
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
export default mongoose.model('SubscriptionPlan', subscriptionPlanSchema);
