import mongoose from 'mongoose';

const moduleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  isActive: { type: Boolean, default: true },
  isDeleted: { type: Boolean, default: false },
  sortOrder: { type: Number, default: 0 },
  screens: [{
    key: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    fields: [{
      key: { type: String, required: true, uppercase: true, trim: true, maxlength: 50 },
      label: { type: String, required: true, trim: true, maxlength: 80 },
      type: { type: String, required: true, enum: ['text', 'number', 'date', 'textarea', 'select', 'checkbox', 'radio'] },
      required: { type: Boolean, default: false },
      placeholder: { type: String, trim: true, maxlength: 120, default: '' },
      options: [{ label: { type: String, required: true, trim: true, maxlength: 80 }, value: { type: String, required: true, trim: true, maxlength: 80 } }],
      min: { type: Number },
      max: { type: Number },
      rows: { type: Number, min: 2, max: 12, default: 4 },
      sortOrder: { type: Number, default: 0 },
      _id: false,
    }],
    _id: false,
  }],
}, { timestamps: true });

export default mongoose.model('Module', moduleSchema);
