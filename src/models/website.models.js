// School Website Builder – one website per school, its pages, media and enquiries; platform catalogue settings.
import mongoose from 'mongoose';
const { Schema } = mongoose;
const id = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });

const menuItem = new Schema({ label: String, type: { type: String, enum: ['PAGE', 'URL'], default: 'PAGE' }, slug: String, url: String, newTab: Boolean, children: [Schema.Types.Mixed] }, { _id: false });

const websiteSchema = new Schema({
  schoolId: id('School', { required: true, unique: true }),
  status: { type: String, enum: ['DRAFT', 'LIVE', 'OFFLINE'], default: 'DRAFT' },
  templateCode: String,
  theme: { primary: String, secondary: String, accent: String, bg: String, text: String, font: String, headingFont: String, radius: Number, logoUrl: String, faviconUrl: String },
  header: { style: String, sticky: { type: Boolean, default: true }, showTopBar: { type: Boolean, default: true }, menuStyle: String, buttonLabel: String, buttonLink: String },
  footer: { style: String, text: String, showMap: { type: Boolean, default: false } },
  menus: { header: [menuItem], footer: [menuItem] },
  seo: { title: String, description: String, image: String, gaId: String, keywords: String },
  social: { facebook: String, instagram: String, youtube: String, x: String, linkedin: String, whatsapp: String },
  contact: { address: String, phone: String, email: String, mapQuery: String, hours: String },
  aiProfile: { about: String, updatedAt: Date },   // what the school wrote about itself, used by the AI helpers
  publishedAt: Date, publishedBy: id('User'),
}, { timestamps: true });

const section = Schema.Types.Mixed;
const pageSchema = new Schema({
  schoolId: id('School', { required: true, index: true }),
  title: { type: String, required: true, trim: true }, slug: { type: String, required: true, trim: true, lowercase: true },
  isHome: { type: Boolean, default: false }, order: { type: Number, default: 0 },
  status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'UNPUBLISHED'], default: 'DRAFT' },
  layout: { type: String, enum: ['FULL', 'SIDEBAR_RIGHT', 'SIDEBAR_LEFT'], default: 'FULL' },
  seo: { title: String, description: String, image: String },
  draft: { sections: [section], sidebar: [section] },
  published: { sections: [section], sidebar: [section], layout: String, title: String },
  hasChanges: { type: Boolean, default: true }, version: { type: Number, default: 0 },
  publishedAt: Date, updatedBy: id('User'),
}, { timestamps: true });
pageSchema.index({ schoolId: 1, slug: 1 }, { unique: true });

const mediaSchema = new Schema({
  schoolId: id('School', { required: true, index: true }),
  name: String, kind: { type: String, enum: ['IMAGE', 'DOCUMENT'], default: 'IMAGE' }, mime: String, bytes: Number, width: Number, height: Number,
  alt: String, folder: { type: String, default: 'General' }, data: { type: String, select: false }, uploadedBy: id('User'),
}, { timestamps: true });

const enquirySchema = new Schema({
  schoolId: id('School', { required: true, index: true }),
  type: { type: String, enum: ['CONTACT', 'ADMISSION'], default: 'CONTACT' },
  name: { type: String, required: true }, phone: String, email: String, className: String, childName: String, message: String,
  page: String, status: { type: String, enum: ['NEW', 'CONTACTED', 'CLOSED'], default: 'NEW' }, admissionId: id('Admission'), ip: String,
}, { timestamps: true });

const catalogSchema = new Schema({
  key: { type: String, default: 'main', unique: true },
  templates: { type: Schema.Types.Mixed, default: {} },      // { code: { active, tier, price, name } }
  disabledComponents: [String], disabledStyles: [String],    // 'GALLERY', 'GALLERY:justified'
  pricing: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });

export const Website = mongoose.model('Website', websiteSchema);
export const WebsitePage = mongoose.model('WebsitePage', pageSchema);
export const WebsiteMedia = mongoose.model('WebsiteMedia', mediaSchema);
export const WebsiteEnquiry = mongoose.model('WebsiteEnquiry', enquirySchema);
export const WebsiteCatalog = mongoose.model('WebsiteCatalog', catalogSchema);
