import mongoose from 'mongoose';
const { Schema } = mongoose;
export const oid = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });
// Every school-owned record carries tenant + branch ids and the compound index.
export function tenantModel(name, definition, indexes = []) {
  const s = new Schema({
    schoolId: oid('School', { required: true, index: true }),
    branchId: oid('Branch', { required: true }),
    createdBy: oid('User'),
    ...definition,
  }, { timestamps: true });
  s.index({ schoolId: 1, branchId: 1, createdAt: -1 });
  indexes.forEach(([spec, opts]) => s.index(spec, opts));
  return mongoose.model(name, s);
}
