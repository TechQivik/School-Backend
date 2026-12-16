import mongoose from 'mongoose';
const subscriptionSchema = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true },
  status: { type: String, enum: ['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'], default: 'PENDING', index: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  amount: { type: Number, required: true, min: 0 },
  modules: [{ type: String }],
  maxStudents: { type: Number, default: 500 },
  maxBranches: { type: Number, default: 1 },
  cancelledAt: { type: Date },
  // Set when the Super Admin suspends the school; the subscription goes back to ACTIVE when the school is made Active again.
  suspendedAt: { type: Date },
  cancelReason: { type: String, default: '', trim: true, maxlength: 300 },
  // Why an ACTIVE subscription stopped being active: CANCELLED by admin, EXPIRED by date, or RENEWED (replaced by a newer one).
  endedReason: { type: String, enum: ['CANCELLED', 'EXPIRED', 'RENEWED'] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
subscriptionSchema.index({ schoolId: 1, status: 1, endDate: 1 });
export default mongoose.model('Subscription', subscriptionSchema);
