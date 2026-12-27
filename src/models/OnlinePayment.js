import mongoose from 'mongoose';
const { Schema } = mongoose;
// One Razorpay payment attempt: a parent paying a fee invoice (money to the school's own account),
// or a School Admin paying for the school's plan (money to the platform).
const onlinePaymentSchema = new Schema({
  kind: { type: String, enum: ['FEE', 'SUBSCRIPTION'], required: true, index: true },
  schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
  invoiceId: { type: Schema.Types.ObjectId, ref: 'FeeInvoice' },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student' },
  planId: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
  subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription' },
  title: { type: String, default: '' },
  amount: { type: Number, required: true, min: 1 },          // rupees
  currency: { type: String, default: 'INR' },
  channel: { type: String, enum: ['CHECKOUT', 'LINK'], required: true }, // website checkout / app payment link
  keyId: String,                                             // which Razorpay account took it
  mode: { type: String, enum: ['TEST', 'LIVE', ''], default: '' },
  orderId: { type: String, index: true },
  linkId: { type: String, index: true },
  linkUrl: String,
  reference: { type: String, index: true },
  paymentId: { type: String, index: true },
  method: String,                                            // upi / card / netbanking …
  status: { type: String, enum: ['CREATED', 'PAID', 'FAILED'], default: 'CREATED', index: true },
  receiptNo: String,
  paidAt: Date,
  validTill: Date,                                           // plan end date after a renewal
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
onlinePaymentSchema.index({ schoolId: 1, kind: 1, createdAt: -1 });
export default mongoose.model('OnlinePayment', onlinePaymentSchema);
