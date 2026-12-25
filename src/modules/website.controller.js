// School Website Builder: School Admin editor API, Super Admin control, and the public site (no login).
// Pages keep a draft and a published copy, so editing never changes the live site until "Publish".
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { asyncHandler } from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import School from '../models/School.js';
import Subscription from '../models/Subscription.js';
import User from '../models/User.js';
import Branch from '../models/Branch.js';
import { Teacher, Admission } from '../models/academic.models.js';
import { Event, Notification } from '../models/ops.models.js';
import { Website, WebsitePage, WebsiteMedia, WebsiteEnquiry, WebsiteCatalog } from '../models/website.models.js';
import { COMPONENTS, TEMPLATES, FONTS, HEADER_STYLES, FOOTER_STYLES, MENU_STYLES, LAYOUTS, ANIMATIONS, PREMIUM_ANIMATIONS, starterPages, DEFAULT_MENU, WEBSITE_DEFAULT_PRICING, templateByCode } from '../config/website.js';

const ok = (res, data, message, status = 200) => res.status(status).json({ success: true, ...(message ? { message } : {}), data });
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(String(v || ''));
const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const GRACE_DAYS = 15;
const RESERVED = new Set(['api', 'admin', 'login', 'preview', 'media', 'apply', 'privacy']);
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-').slice(0, 60);

// ------------------------------------------------------------------ catalogue
async function catalog() {
  const c = (await WebsiteCatalog.findOne({ key: 'main' }).lean()) || { templates: {}, disabledComponents: [], disabledStyles: [], pricing: {} };
  const templates = TEMPLATES.map((t) => { const o = c.templates?.[t.code] || {}; return { ...t, name: o.name || t.name, tier: o.tier || t.tier, price: o.price ?? (t.tier === 'PREMIUM' ? WEBSITE_DEFAULT_PRICING.premiumTemplate : 0), active: o.active !== false }; });
  const disabledC = new Set(c.disabledComponents || []), disabledS = new Set(c.disabledStyles || []);
  const components = Object.fromEntries(Object.entries(COMPONENTS).map(([k, v]) => [k, { ...v, disabled: disabledC.has(k), styles: v.styles.map(([code, name, premium]) => ({ code, name, premium: !!premium, disabled: disabledS.has(`${k}:${code}`) })) }]));
  return { templates, components, pricing: { ...WEBSITE_DEFAULT_PRICING, ...(c.pricing || {}) }, disabledComponents: [...disabledC], disabledStyles: [...disabledS] };
}
const accessOf = (school) => { const a = school?.websiteAccess || {}; return { enabled: !!a.enabled, type: a.type || 'STATIC', maxPages: Math.max(1, Number(a.maxPages) || 10) + Math.max(0, Number(a.extraPages) || 0), extraPages: Number(a.extraPages) || 0, premiumTemplates: !!a.premiumTemplates, premiumComponents: !!a.premiumComponents, allowedTemplates: a.allowedTemplates || [], mediaLimitMb: Number(a.mediaLimitMb) || 100, customDomain: a.customDomain || '' }; };
function templateState(t, acc) {
  if (!t.active) return 'Not available';
  if (acc.allowedTemplates.length && !acc.allowedTemplates.includes(t.code)) return 'Not in your plan';
  if (t.tier === 'PREMIUM' && !acc.premiumTemplates) return 'Premium – ask Techqivik to unlock';
  return '';
}

// ------------------------------------------------------------------ sanitising
const safeLink = (v) => { const s = str(v, 500); if (!s) return ''; if (/^(https?:\/\/|\/|#|mailto:|tel:)/i.test(s) && !/^\/\//.test(s)) return s; if (/^[a-z0-9-]+$/i.test(s)) return `/${s}`; return ''; };
const safeImage = (v) => { const s = str(v, 600); if (!s) return ''; if (/^media:[a-f\d]{24}$/i.test(s) || /^https:\/\//i.test(s)) return s; return ''; };
const safeVideo = (v) => { const s = str(v, 500); return /^https:\/\//i.test(s) ? s : ''; };
function cleanValue(key, v, depth = 0) {
  if (depth > 4) return undefined;
  if (Array.isArray(v)) return v.slice(0, 40).map((x) => cleanValue(key, x, depth + 1)).filter((x) => x !== undefined);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [str(k, 40), cleanValue(k, x, depth + 1)]).filter(([, x]) => x !== undefined));
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.max(-1e9, Math.min(1e9, v)) : 0;
  if (typeof v !== 'string') return undefined;
  if (/link$/i.test(key)) return safeLink(v);
  if (key === 'image' || key === 'file' || key === 'logoUrl' || key === 'faviconUrl') return safeImage(v);
  if (key === 'videoUrl' || key === 'url') return safeVideo(v);
  return str(v, 4000);
}
function cleanSection(s, acc, cat) {
  const comp = cat.components[s?.component];
  if (!comp) throw new HttpError(400, `Unknown section type ${str(s?.component, 30)}.`);
  if (comp.disabled) throw new HttpError(400, `${comp.name} is not available.`);
  const style = comp.styles.find((x) => x.code === s.style) || comp.styles[0];
  if (style.disabled) throw new HttpError(400, `${comp.name} style "${style.name}" is not available.`);
  if (style.premium && !acc.premiumComponents) throw new HttpError(402, `${comp.name} – "${style.name}" is a premium style. Ask Techqivik to unlock premium components.`);
  const d = s.design || {};
  const animation = ANIMATIONS.some(([a]) => a === d.animation) ? d.animation : 'none';
  if (PREMIUM_ANIMATIONS.includes(animation) && !acc.premiumComponents) throw new HttpError(402, 'This animation is a premium feature.');
  return {
    id: /^[a-z0-9_-]{4,24}$/i.test(s.id || '') ? s.id : `s_${crypto.randomBytes(4).toString('hex')}`,
    component: s.component, style: style.code,
    content: cleanValue('content', s.content || {}) || {}, settings: cleanValue('settings', s.settings || {}) || {},
    design: { animation, paddingY: ['sm', 'md', 'lg', 'none'].includes(d.paddingY) ? d.paddingY : 'md', background: isHex(d.background) || ['primary', 'secondary', 'accent', 'soft', 'dark', 'none', ''].includes(d.background) ? (d.background || '') : '',
      bgImage: safeImage(d.bgImage), textColor: isHex(d.textColor) ? d.textColor : '', fullWidth: !!d.fullWidth, hideMobile: !!d.hideMobile, hideDesktop: !!d.hideDesktop, anchor: slugify(d.anchor || '') },
  };
}
function cleanSections(list, acc, cat) {
  if (!Array.isArray(list)) return [];
  if (list.length > 40) throw new HttpError(400, 'A page can have up to 40 sections.');
  const out = list.map((s) => cleanSection(s, acc, cat));
  if (JSON.stringify(out).length > 400000) throw new HttpError(400, 'This page is too large. Split it into two pages.');
  return out;
}
/** Static websites keep the template layout: same sections in the same order, only the words / pictures change. */
function lockStructure(next, prev) {
  if (next.length !== prev.length || next.some((s, i) => s.component !== prev[i].component || s.style !== prev[i].style))
    throw new HttpError(403, 'Your school has a Static website: you can change text and pictures, but not add, remove or move sections. Ask Techqivik for a Dynamic website.');
  return next.map((s, i) => ({ ...s, id: prev[i].id, design: prev[i].design, settings: prev[i].settings }));
}
const withIds = (sections) => sections.map((s) => ({ id: `s_${crypto.randomBytes(4).toString('hex')}`, ...s }));

// ------------------------------------------------------------------ school-side guard + first-time setup
export const requireWebsite = asyncHandler(async (req, _res, next) => {
  const school = await School.findById(req.user.schoolId).select('name code logoUrl address phone email websiteAccess onlineAdmission').lean();
  const acc = accessOf(school);
  if (!acc.enabled) throw new HttpError(403, 'The website builder is not enabled for your school. Please contact Techqivik to enable it.');
  req.site = { school, acc };
  next();
});
async function firstTemplate(acc, cat) { return cat.templates.find((t) => !templateState(t, acc)) || cat.templates[0]; }
function applyTheme(site, tpl, school) {
  site.templateCode = tpl.code;
  site.theme = { ...tpl.theme, logoUrl: site.theme?.logoUrl || '', faviconUrl: site.theme?.faviconUrl || '' };
  site.header = { ...(site.header || {}), style: tpl.header, menuStyle: tpl.menu, sticky: site.header?.sticky ?? true, showTopBar: site.header?.showTopBar ?? true, buttonLabel: site.header?.buttonLabel ?? 'Admissions', buttonLink: site.header?.buttonLink ?? '/admissions' };
  site.footer = { ...(site.footer || {}), style: tpl.footer, text: site.footer?.text ?? `© ${new Date().getFullYear()} ${school.name}. All rights reserved.` };
}
async function seedPages(schoolId, tpl, acc, cat, userId) {
  let pages = starterPages(tpl);
  if (acc.type === 'STATIC') pages = pages.slice(0, cat.pricing.staticPages || 6);
  else pages = pages.slice(0, acc.maxPages);
  await WebsitePage.deleteMany({ schoolId });
  const docs = await WebsitePage.insertMany(pages.map((p, i) => { const sections = withIds(p.sections), sidebar = withIds(p.sidebar || []);
    return { schoolId, title: p.title, slug: p.slug, isHome: !!p.isHome, order: i, status: 'DRAFT', layout: p.layout || 'FULL', seo: {}, draft: { sections, sidebar }, published: { sections: [], sidebar: [] }, hasChanges: true, version: 0, updatedBy: userId }; }));
  return docs;
}
async function ensureSite(req) {
  const { school, acc } = req.site;
  let site = await Website.findOne({ schoolId: school._id });
  if (site) return site;
  const cat = await catalog();
  const tpl = await firstTemplate(acc, cat);
  const draft = { schoolId: school._id, status: 'DRAFT', contact: { address: school.address || '', phone: school.phone || '', email: school.email || '', mapQuery: school.address || school.name }, seo: { title: school.name, description: `${school.name} – admissions, academics, facilities and news.` }, social: {} };
  applyTheme(draft, tpl, school);
  draft.theme.logoUrl = /^https:\/\//.test(school.logoUrl || '') ? school.logoUrl : '';
  const pages = await seedPages(school._id, tpl, acc, cat, req.user._id);
  draft.menus = { header: DEFAULT_MENU(pages.filter((p) => p.slug !== 'faculty' && p.slug !== 'news-events')), footer: DEFAULT_MENU(pages.slice(1, 5)) };
  try { await Website.create(draft); } catch (e) { if (e?.code !== 11000) throw e; }
  return Website.findOne({ schoolId: school._id });
}
const pageSummary = (p) => ({ _id: p._id, title: p.title, slug: p.slug, isHome: p.isHome, order: p.order, status: p.status, layout: p.layout, hasChanges: p.hasChanges, publishedAt: p.publishedAt, updatedAt: p.updatedAt, sections: (p.draft?.sections || []).length });
async function mediaUsed(schoolId) { const r = await WebsiteMedia.aggregate([{ $match: { schoolId: new mongoose.Types.ObjectId(String(schoolId)) } }, { $group: { _id: null, b: { $sum: '$bytes' } } }]); return r[0]?.b || 0; }

// ------------------------------------------------------------------ school API
export const getWebsite = asyncHandler(async (req, res) => {
  const site = await ensureSite(req);
  const { school, acc } = req.site;
  const [pages, cat, used, newEnq] = await Promise.all([WebsitePage.find({ schoolId: school._id }).sort({ order: 1 }).lean(), catalog(), mediaUsed(school._id), WebsiteEnquiry.countDocuments({ schoolId: school._id, status: 'NEW' })]);
  ok(res, {
    site, pages: pages.map(pageSummary), code: school.code, schoolName: school.name, publicPath: `/site/${String(school.code).toLowerCase()}`,
    onlineAdmission: !!school.onlineAdmission?.enabled, newEnquiries: newEnq,
    access: { ...acc, used: pages.length, mediaUsedMb: Math.round(used / 1048576 * 10) / 10 },
    catalog: { templates: cat.templates.map((t) => ({ code: t.code, name: t.name, tier: t.tier, about: t.about, theme: t.theme, header: t.header, footer: t.footer, menu: t.menu, recipe: t.recipe, locked: templateState(t, acc) })),
      components: Object.fromEntries(Object.entries(cat.components).filter(([, v]) => !v.disabled).map(([k, v]) => [k, { ...v, styles: v.styles.filter((s) => !s.disabled).map((s) => ({ ...s, locked: s.premium && !acc.premiumComponents })) }])),
      fonts: FONTS, headerStyles: HEADER_STYLES, footerStyles: FOOTER_STYLES, menuStyles: MENU_STYLES, layouts: LAYOUTS, animations: ANIMATIONS.map(([c, n]) => [c, n, PREMIUM_ANIMATIONS.includes(c) && !acc.premiumComponents]) },
  });
});

export const saveSettings = asyncHandler(async (req, res) => {
  const site = await ensureSite(req);
  const b = req.body || {};
  if (b.theme) {
    const t = b.theme, next = { ...site.theme.toObject?.() ?? site.theme };
    for (const k of ['primary', 'secondary', 'accent', 'bg', 'text']) if (t[k] !== undefined) { if (!isHex(t[k])) throw new HttpError(400, `Choose a valid colour for ${k}.`); next[k] = t[k]; }
    for (const k of ['font', 'headingFont']) if (t[k] !== undefined) { if (!FONTS.includes(t[k])) throw new HttpError(400, 'Choose a font from the list.'); next[k] = t[k]; }
    if (t.radius !== undefined) next.radius = Math.max(0, Math.min(28, Number(t.radius) || 0));
    for (const k of ['logoUrl', 'faviconUrl']) if (t[k] !== undefined) next[k] = safeImage(t[k]);
    site.theme = next;
  }
  if (b.header) {
    const h = b.header, next = { ...(site.header?.toObject?.() ?? site.header) };
    if (h.style !== undefined) { if (!HEADER_STYLES.some(([c]) => c === h.style)) throw new HttpError(400, 'Choose a header style from the list.'); next.style = h.style; }
    if (h.menuStyle !== undefined) { if (!MENU_STYLES.some(([c]) => c === h.menuStyle)) throw new HttpError(400, 'Choose a menu style from the list.'); next.menuStyle = h.menuStyle; }
    for (const k of ['sticky', 'showTopBar']) if (h[k] !== undefined) next[k] = !!h[k];
    if (h.buttonLabel !== undefined) next.buttonLabel = str(h.buttonLabel, 40);
    if (h.buttonLink !== undefined) next.buttonLink = safeLink(h.buttonLink);
    site.header = next;
  }
  if (b.footer) {
    const f = b.footer, next = { ...(site.footer?.toObject?.() ?? site.footer) };
    if (f.style !== undefined) { if (!FOOTER_STYLES.some(([c]) => c === f.style)) throw new HttpError(400, 'Choose a footer style from the list.'); next.style = f.style; }
    if (f.text !== undefined) next.text = str(f.text, 300);
    if (f.showMap !== undefined) next.showMap = !!f.showMap;
    site.footer = next;
  }
  if (b.seo) { const s = b.seo; site.seo = { title: str(s.title, 70), description: str(s.description, 170), keywords: str(s.keywords, 200), image: safeImage(s.image), gaId: /^(G|UA)-[A-Z0-9-]{4,20}$/i.test(s.gaId || '') ? s.gaId.toUpperCase() : '' }; }
  if (b.social) { const s = {}; for (const k of ['facebook', 'instagram', 'youtube', 'x', 'linkedin']) s[k] = /^https:\/\//i.test(b.social[k] || '') ? str(b.social[k], 300) : ''; s.whatsapp = str(b.social.whatsapp, 15).replace(/\D/g, ''); site.social = s; }
  if (b.contact) { const c = b.contact; site.contact = { address: str(c.address, 300), phone: str(c.phone, 40), email: str(c.email, 120), mapQuery: str(c.mapQuery, 200), hours: str(c.hours, 120) }; }
  await site.save();
  ok(res, { site }, 'Website settings saved.');
});

export const chooseTemplate = asyncHandler(async (req, res) => {
  const site = await ensureSite(req);
  const { school, acc } = req.site;
  const cat = await catalog();
  const tpl = cat.templates.find((t) => t.code === req.body?.code);
  if (!tpl) throw new HttpError(404, 'Template not found.');
  const why = templateState(tpl, acc);
  if (why) throw new HttpError(402, `${tpl.name}: ${why}.`);
  applyTheme(site, tpl, school);
  if (req.body?.mode === 'fresh') {
    const pages = await seedPages(school._id, templateByCode(tpl.code) || tpl, acc, cat, req.user._id);
    site.menus = { header: DEFAULT_MENU(pages.filter((p) => p.slug !== 'faculty' && p.slug !== 'news-events')), footer: DEFAULT_MENU(pages.slice(1, 5)) };
    site.status = site.status === 'LIVE' ? 'LIVE' : 'DRAFT';
  }
  await site.save();
  ok(res, { site }, req.body?.mode === 'fresh' ? `${tpl.name} applied with its starter pages. Publish when ready.` : `${tpl.name} look applied. Your pages and content are kept.`);
});

function cleanMenu(items, slugs, depth = 0) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, depth ? 12 : 14).map((m) => {
    const type = m?.type === 'URL' ? 'URL' : 'PAGE';
    const item = { label: str(m?.label, 40), type, slug: type === 'PAGE' ? str(m?.slug, 60) : '', url: type === 'URL' ? safeLink(m?.url) : '', newTab: !!m?.newTab, children: depth ? [] : cleanMenu(m?.children, slugs, 1) };
    if (!item.label) throw new HttpError(400, 'Every menu item needs a label.');
    if (type === 'PAGE' && item.slug && !slugs.has(item.slug)) throw new HttpError(400, `Menu "${item.label}" links to a page that does not exist.`);
    if (type === 'URL' && !item.url) throw new HttpError(400, `Menu "${item.label}" needs a valid link (https://… or /page).`);
    return item;
  });
}
export const saveMenus = asyncHandler(async (req, res) => {
  const site = await ensureSite(req);
  const slugs = new Set((await WebsitePage.find({ schoolId: site.schoolId }).select('slug').lean()).map((p) => p.slug));
  site.menus = { header: cleanMenu(req.body?.header, slugs), footer: cleanMenu(req.body?.footer, slugs) };
  await site.save();
  ok(res, { menus: site.menus }, 'Menus saved.');
});

async function pageOf(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid page.');
  const p = await WebsitePage.findOne({ _id: req.params.id, schoolId: req.site.school._id });
  if (!p) throw new HttpError(404, 'Page not found.');
  return p;
}
export const getPage = asyncHandler(async (req, res) => ok(res, { page: await pageOf(req) }));

export const createPage = asyncHandler(async (req, res) => {
  await ensureSite(req);
  const { school, acc } = req.site;
  if (acc.type !== 'DYNAMIC') throw new HttpError(403, 'Your school has a Static website with fixed pages. Ask Techqivik for a Dynamic website to add pages.');
  const count = await WebsitePage.countDocuments({ schoolId: school._id });
  if (count >= acc.maxPages) throw new HttpError(402, `Your plan allows ${acc.maxPages} pages. Ask Techqivik for extra pages.`);
  const title = str(req.body?.title, 80);
  if (!title) throw new HttpError(400, 'Page title is required.');
  const slug = slugify(req.body?.slug || title);
  if (!slug || RESERVED.has(slug)) throw new HttpError(400, 'Choose another page address.');
  if (await WebsitePage.exists({ schoolId: school._id, slug })) throw new HttpError(409, `A page with the address /${slug} already exists.`);
  const cat = await catalog();
  let sections = [], sidebar = [];
  if (req.body?.copyFrom && mongoose.isValidObjectId(req.body.copyFrom)) { const src = await WebsitePage.findOne({ _id: req.body.copyFrom, schoolId: school._id }).lean(); if (src) { sections = withIds(src.draft.sections || []); sidebar = withIds(src.draft.sidebar || []); } }
  else sections = cleanSections([{ component: 'BANNER', style: 'hero-center', content: { ...COMPONENTS.BANNER.defaults, title, subtitle: '', buttonLabel: '', button2Label: '' }, settings: { height: 'md', overlay: 45 }, design: { animation: 'fade' } }, { component: 'TEXT', style: 'text-only', content: { ...COMPONENTS.TEXT.defaults, eyebrow: '', title, image: '', buttonLabel: '' }, settings: { align: 'left' } }], acc, cat);
  const layout = LAYOUTS.some(([l]) => l === req.body?.layout) ? req.body.layout : 'FULL';
  const page = await WebsitePage.create({ schoolId: school._id, title, slug, order: count, layout, draft: { sections, sidebar }, published: { sections: [], sidebar: [] }, updatedBy: req.user._id });
  ok(res, { page }, 'Page created.', 201);
});

export const updatePage = asyncHandler(async (req, res) => {
  const page = await pageOf(req);
  const { acc } = req.site;
  const b = req.body || {};
  if (b.version !== undefined && b.updatedAt && page.updatedAt && new Date(b.updatedAt).getTime() < page.updatedAt.getTime() - 1000) throw new HttpError(409, 'This page was changed on another device. Reload to see the latest version.');
  const cat = await catalog();
  if (b.title !== undefined) { const t = str(b.title, 80); if (!t) throw new HttpError(400, 'Page title is required.'); page.title = t; }
  if (b.slug !== undefined && acc.type === 'DYNAMIC' && !page.isHome) {
    const slug = slugify(b.slug);
    if (!slug || RESERVED.has(slug)) throw new HttpError(400, 'Choose another page address.');
    if (slug !== page.slug && await WebsitePage.exists({ schoolId: page.schoolId, slug })) throw new HttpError(409, `A page with the address /${slug} already exists.`);
    if (slug !== page.slug) { const old = page.slug; page.slug = slug; await renameInMenus(page.schoolId, old, slug); }
  }
  if (b.layout !== undefined && acc.type === 'DYNAMIC') page.layout = LAYOUTS.some(([l]) => l === b.layout) ? b.layout : 'FULL';
  if (b.seo) page.seo = { title: str(b.seo.title, 70), description: str(b.seo.description, 170), image: safeImage(b.seo.image) };
  if (b.sections !== undefined) { let s = cleanSections(b.sections, acc, cat); if (acc.type === 'STATIC') s = lockStructure(s, page.draft.sections || []); page.draft.sections = s; page.markModified?.('draft'); }
  if (b.sidebar !== undefined) { let s = cleanSections(b.sidebar, acc, cat); if (acc.type === 'STATIC') s = lockStructure(s, page.draft.sidebar || []); page.draft.sidebar = s; page.markModified?.('draft'); }
  page.hasChanges = true; page.updatedBy = req.user._id;
  await page.save();
  ok(res, { page }, 'Draft saved.');
});
async function renameInMenus(schoolId, from, to) {
  const site = await Website.findOne({ schoolId }); if (!site) return;
  const fix = (items) => (items || []).map((m) => ({ ...(m.toObject?.() ?? m), slug: m.slug === from ? to : m.slug, children: fix(m.children) }));
  site.menus = { header: fix(site.menus?.header), footer: fix(site.menus?.footer) };
  await site.save();
}

export const deletePage = asyncHandler(async (req, res) => {
  const page = await pageOf(req);
  if (req.site.acc.type !== 'DYNAMIC') throw new HttpError(403, 'Pages of a Static website cannot be deleted.');
  if (page.isHome) throw new HttpError(400, 'The home page cannot be deleted. Make another page the home page first.');
  await WebsitePage.deleteOne({ _id: page._id, schoolId: page.schoolId });
  const site = await Website.findOne({ schoolId: page.schoolId });
  if (site) { const drop = (items) => (items || []).filter((m) => m.slug !== page.slug).map((m) => ({ ...(m.toObject?.() ?? m), children: drop(m.children) })); site.menus = { header: drop(site.menus?.header), footer: drop(site.menus?.footer) }; await site.save(); }
  ok(res, { _id: page._id }, 'Page deleted and removed from menus.');
});

function publishOne(page, userId) {
  page.published = { sections: page.draft.sections || [], sidebar: page.draft.sidebar || [], layout: page.layout, title: page.title };
  page.markModified?.('published'); page.status = 'PUBLISHED'; page.hasChanges = false; page.version = (page.version || 0) + 1; page.publishedAt = new Date(); page.updatedBy = userId;
}
export const publishPage = asyncHandler(async (req, res) => {
  const page = await pageOf(req); publishOne(page, req.user._id); await page.save();
  const site = await Website.findOne({ schoolId: page.schoolId });
  ok(res, { page: pageSummary(page), siteStatus: site?.status }, site?.status === 'LIVE' ? `"${page.title}" is published.` : `"${page.title}" is published. Press "Publish website" to put the site online.`);
});
export const unpublishPage = asyncHandler(async (req, res) => {
  const page = await pageOf(req);
  if (page.isHome) throw new HttpError(400, 'The home page cannot be unpublished.');
  page.status = 'UNPUBLISHED'; await page.save();
  ok(res, { page: pageSummary(page) }, `"${page.title}" is hidden from the website.`);
});
export const setHome = asyncHandler(async (req, res) => {
  const page = await pageOf(req);
  await WebsitePage.updateMany({ schoolId: page.schoolId, isHome: true }, { $set: { isHome: false } });
  page.isHome = true; if (page.status === 'UNPUBLISHED') page.status = 'DRAFT'; await page.save();
  ok(res, { page: pageSummary(page) }, `"${page.title}" is now the home page.`);
});
export const reorderPages = asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => mongoose.isValidObjectId(x)) : [];
  await Promise.all(ids.map((id, i) => WebsitePage.updateOne({ _id: id, schoolId: req.site.school._id }, { $set: { order: i } })));
  ok(res, { ids }, 'Page order saved.');
});
export const publishSite = asyncHandler(async (req, res) => {
  const site = await ensureSite(req);
  const pages = await WebsitePage.find({ schoolId: site.schoolId, status: { $ne: 'UNPUBLISHED' } }).lean();
  for (const p of pages) if (p.hasChanges || p.status === 'DRAFT') {
    await WebsitePage.updateOne({ _id: p._id }, { $set: { published: { sections: p.draft?.sections || [], sidebar: p.draft?.sidebar || [], layout: p.layout, title: p.title }, status: 'PUBLISHED', hasChanges: false, version: (p.version || 0) + 1, publishedAt: new Date(), updatedBy: req.user._id } });
  }
  if (!pages.some((p) => p.isHome)) throw new HttpError(400, 'Choose a home page before publishing.');
  site.status = 'LIVE'; site.publishedAt = new Date(); site.publishedBy = req.user._id; await site.save();
  ok(res, { site, published: pages.length }, `Website is live with ${pages.length} pages.`);
});
export const takeOffline = asyncHandler(async (req, res) => {
  const site = await ensureSite(req); site.status = 'OFFLINE'; await site.save();
  ok(res, { site }, 'Website is offline. Visitors see a "coming soon" page.');
});

// Signed preview link (2 hours) – works in any browser and from the mobile app without logging in.
const SECRET = () => process.env.QR_SECRET || process.env.JWT_SECRET || 'dev-secret';
const sign = (schoolId, pageId, exp) => crypto.createHmac('sha256', SECRET()).update(`site-preview:${schoolId}:${pageId}:${exp}`).digest('base64url').slice(0, 22);
export const previewLink = asyncHandler(async (req, res) => {
  const page = await pageOf(req);
  const exp = Math.floor(Date.now() / 1000) + 7200;
  const token = `${page._id}.${exp}.${sign(page.schoolId, page._id, exp)}`;
  ok(res, { token, path: `/site/${String(req.site.school.code).toLowerCase()}/${page.isHome ? '' : page.slug}?preview=${token}` });
});
function readPreview(schoolId, token) {
  const [pageId, exp, sig] = String(token || '').split('.');
  if (!pageId || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  const want = sign(schoolId, pageId, exp);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  return pageId;
}

// ------------------------------------------------------------------ media
const MEDIA_RULES = { 'image/jpeg': 1.5, 'image/png': 1.5, 'image/webp': 1.5, 'image/gif': 1.5, 'application/pdf': 4 };
export const listMedia = asyncHandler(async (req, res) => {
  const items = await WebsiteMedia.find({ schoolId: req.site.school._id }).sort({ createdAt: -1 }).limit(500).lean();
  const used = items.reduce((t, m) => t + (m.bytes || 0), 0);
  ok(res, { items: items.map(({ data, ...m }) => ({ ...m, ref: `media:${m._id}`, url: `/public/site-media/${m._id}` })), usedMb: Math.round(used / 1048576 * 10) / 10, limitMb: req.site.acc.mediaLimitMb });
});
export const uploadMedia = asyncHandler(async (req, res) => {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(req.body?.dataUrl || ''));
  if (!m || !MEDIA_RULES[m[1]]) throw new HttpError(400, 'Upload a JPG, PNG, WebP, GIF or PDF file.');
  const bytes = Buffer.from(m[2], 'base64').length;
  if (bytes > MEDIA_RULES[m[1]] * 1048576) throw new HttpError(400, `File is too large (max ${MEDIA_RULES[m[1]]} MB).`);
  const used = await mediaUsed(req.site.school._id);
  if (used + bytes > req.site.acc.mediaLimitMb * 1048576) throw new HttpError(402, `Media storage is full (${req.site.acc.mediaLimitMb} MB). Delete unused files or ask Techqivik for more space.`);
  const doc = await WebsiteMedia.create({ schoolId: req.site.school._id, name: str(req.body?.name || 'file', 120), kind: m[1] === 'application/pdf' ? 'DOCUMENT' : 'IMAGE', mime: m[1], bytes,
    width: Number(req.body?.width) || undefined, height: Number(req.body?.height) || undefined, alt: str(req.body?.alt, 200), folder: str(req.body?.folder || 'General', 40), data: m[2], uploadedBy: req.user._id });
  const { data, ...rest } = doc.toObject ? doc.toObject() : doc;
  ok(res, { item: { ...rest, ref: `media:${doc._id}`, url: `/public/site-media/${doc._id}` } }, 'Uploaded.', 201);
});
export const updateMedia = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid file.');
  const set = {}; for (const k of ['alt', 'name', 'folder']) if (req.body?.[k] !== undefined) set[k] = str(req.body[k], k === 'alt' ? 200 : 120);
  const item = await WebsiteMedia.findOneAndUpdate({ _id: req.params.id, schoolId: req.site.school._id }, { $set: set }, { new: true }).lean();
  if (!item) throw new HttpError(404, 'File not found.');
  ok(res, { item }, 'Saved.');
});
export const deleteMedia = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid file.');
  const r = await WebsiteMedia.deleteOne({ _id: req.params.id, schoolId: req.site.school._id });
  if (!r.deletedCount) throw new HttpError(404, 'File not found.');
  ok(res, { _id: req.params.id }, 'File deleted. Pages that used it will show no picture there.');
});

// ------------------------------------------------------------------ enquiries
export const listEnquiries = asyncHandler(async (req, res) => {
  const q = { schoolId: req.site.school._id }; if (['NEW', 'CONTACTED', 'CLOSED'].includes(req.query.status)) q.status = req.query.status;
  ok(res, { items: await WebsiteEnquiry.find(q).sort({ createdAt: -1 }).limit(300).lean() });
});
export const updateEnquiry = asyncHandler(async (req, res) => {
  if (!['NEW', 'CONTACTED', 'CLOSED'].includes(req.body?.status)) throw new HttpError(400, 'Choose a status.');
  const item = await WebsiteEnquiry.findOneAndUpdate({ _id: req.params.id, schoolId: req.site.school._id }, { $set: { status: req.body.status } }, { new: true }).lean();
  if (!item) throw new HttpError(404, 'Enquiry not found.');
  ok(res, { item }, 'Saved.');
});
export const convertEnquiry = asyncHandler(async (req, res) => {
  const enq = await WebsiteEnquiry.findOne({ _id: req.params.id, schoolId: req.site.school._id });
  if (!enq) throw new HttpError(404, 'Enquiry not found.');
  if (enq.admissionId) throw new HttpError(409, 'This enquiry is already in Admissions.');
  const branch = await Branch.findOne({ schoolId: enq.schoolId }).sort({ createdAt: 1 }).select('_id').lean();
  const adm = await Admission.create({ schoolId: enq.schoolId, branchId: branch?._id, applicantName: enq.childName || enq.name, appliedClass: enq.className || '', parentName: enq.name, phone: enq.phone, email: enq.email, remarks: `From website: ${enq.message || ''}`.slice(0, 500), source: 'WEBSITE', status: 'APPLIED', createdBy: req.user._id });
  enq.admissionId = adm._id; enq.status = 'CONTACTED'; await enq.save();
  ok(res, { item: enq, admissionId: adm._id }, 'Added to Admissions.');
});

// ------------------------------------------------------------------ Super Admin
const yearly = (acc, p) => !acc.enabled ? 0 : acc.type === 'STATIC' ? p.staticYearly : p.dynamicYearly + Math.ceil((acc.extraPages || 0) / Math.max(1, p.extraPagePack)) * p.extraPagePackPrice + (acc.premiumTemplates ? p.premiumTemplate : 0) + (acc.premiumComponents ? p.premiumComponents : 0);
export const adminListWebsites = asyncHandler(async (_req, res) => {
  const [schools, sites, counts, enq, cat] = await Promise.all([
    School.find({}).select('name code status websiteAccess').sort({ name: 1 }).lean(), Website.find({}).select('schoolId status templateCode publishedAt').lean(),
    WebsitePage.aggregate([{ $group: { _id: '$schoolId', pages: { $sum: 1 }, published: { $sum: { $cond: [{ $eq: ['$status', 'PUBLISHED'] }, 1, 0] } } } }]),
    WebsiteEnquiry.aggregate([{ $group: { _id: '$schoolId', n: { $sum: 1 } } }]), catalog()]);
  const site = new Map(sites.map((s) => [String(s.schoolId), s])), cnt = new Map(counts.map((c) => [String(c._id), c])), en = new Map(enq.map((e) => [String(e._id), e.n]));
  ok(res, { pricing: cat.pricing, templates: cat.templates.map((t) => ({ code: t.code, name: t.name, tier: t.tier, active: t.active })), items: schools.map((s) => { const acc = accessOf(s), w = site.get(String(s._id)), c = cnt.get(String(s._id));
    return { schoolId: s._id, name: s.name, code: s.code, schoolStatus: s.status, access: { ...acc, maxPages: Number(s.websiteAccess?.maxPages) || 10, priceNote: s.websiteAccess?.priceNote || '' }, siteStatus: w?.status || (acc.enabled ? 'NOT_STARTED' : 'DISABLED'), template: w?.templateCode || '', publishedAt: w?.publishedAt || null, pages: c?.pages || 0, publishedPages: c?.published || 0, enquiries: en.get(String(s._id)) || 0, yearlyCharge: yearly(acc, cat.pricing), publicPath: `/site/${String(s.code).toLowerCase()}` }; }) });
});
export const adminSaveAccess = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.schoolId)) throw new HttpError(400, 'Invalid school.');
  const b = req.body || {};
  const school = await School.findById(req.params.schoolId);
  if (!school) throw new HttpError(404, 'School not found.');
  const prev = school.websiteAccess?.toObject?.() ?? school.websiteAccess ?? {};
  const codes = new Set(TEMPLATES.map((t) => t.code));
  const next = { ...prev,
    enabled: b.enabled !== undefined ? !!b.enabled : !!prev.enabled,
    type: b.type ? (['STATIC', 'DYNAMIC'].includes(b.type) ? b.type : (() => { throw new HttpError(400, 'Type must be Static or Dynamic.'); })()) : prev.type || 'STATIC',
    maxPages: b.maxPages !== undefined ? Math.max(1, Math.min(200, Number(b.maxPages) || 1)) : prev.maxPages ?? 10,
    extraPages: b.extraPages !== undefined ? Math.max(0, Math.min(500, Number(b.extraPages) || 0)) : prev.extraPages ?? 0,
    premiumTemplates: b.premiumTemplates !== undefined ? !!b.premiumTemplates : !!prev.premiumTemplates,
    premiumComponents: b.premiumComponents !== undefined ? !!b.premiumComponents : !!prev.premiumComponents,
    allowedTemplates: Array.isArray(b.allowedTemplates) ? b.allowedTemplates.filter((c) => codes.has(c)) : prev.allowedTemplates || [],
    mediaLimitMb: b.mediaLimitMb !== undefined ? Math.max(10, Math.min(5000, Number(b.mediaLimitMb) || 100)) : prev.mediaLimitMb ?? 100,
    customDomain: b.customDomain !== undefined ? (/^$|^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(str(b.customDomain, 120)) ? str(b.customDomain, 120).toLowerCase() : (() => { throw new HttpError(400, 'Enter a domain like www.school.in'); })()) : prev.customDomain || '',
    priceNote: b.priceNote !== undefined ? str(b.priceNote, 200) : prev.priceNote || '',
  };
  if (next.enabled && !prev.enabled) next.enabledAt = new Date();
  school.websiteAccess = next; await school.save();
  if (!next.enabled) await Website.updateOne({ schoolId: school._id, status: 'LIVE' }, { $set: { status: 'OFFLINE' } });
  ok(res, { access: next }, next.enabled ? `Website ${next.type === 'DYNAMIC' ? 'Dynamic' : 'Static'} access saved for ${school.name}.` : `Website turned off for ${school.name}.`);
});
export const adminGetCatalog = asyncHandler(async (_req, res) => {
  const c = await catalog();
  ok(res, { templates: c.templates, components: Object.fromEntries(Object.entries(c.components).map(([k, v]) => [k, { name: v.name, group: v.group, disabled: v.disabled, styles: v.styles }])), pricing: c.pricing, defaults: WEBSITE_DEFAULT_PRICING });
});
export const adminSaveCatalog = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const doc = (await WebsiteCatalog.findOne({ key: 'main' })) || await WebsiteCatalog.create({ key: 'main', templates: {}, disabledComponents: [], disabledStyles: [], pricing: {} });
  if (b.templates && typeof b.templates === 'object') {
    const t = {}; for (const tpl of TEMPLATES) { const o = b.templates[tpl.code]; if (!o) continue; t[tpl.code] = { active: o.active !== false, tier: o.tier === 'PREMIUM' ? 'PREMIUM' : 'FREE', price: Math.max(0, Number(o.price) || 0), name: str(o.name || tpl.name, 60) }; }
    doc.templates = { ...(doc.templates || {}), ...t }; doc.markModified?.('templates');
  }
  if (Array.isArray(b.disabledComponents)) doc.disabledComponents = b.disabledComponents.filter((k) => COMPONENTS[k]);
  if (Array.isArray(b.disabledStyles)) doc.disabledStyles = b.disabledStyles.filter((k) => { const [c, s] = String(k).split(':'); return COMPONENTS[c]?.styles.some(([x]) => x === s); });
  if (b.pricing && typeof b.pricing === 'object') { const p = {}; for (const k of Object.keys(WEBSITE_DEFAULT_PRICING)) if (k !== 'currency' && b.pricing[k] !== undefined) p[k] = Math.max(0, Number(b.pricing[k]) || 0); doc.pricing = { ...(doc.pricing || {}), ...p }; doc.markModified?.('pricing'); }
  await doc.save();
  ok(res, await catalog().then((c) => ({ pricing: c.pricing, templates: c.templates })), 'Website catalogue saved.');
});

// ------------------------------------------------------------------ public site
async function publicSchool(code) {
  const school = await School.findOne({ code: String(code || '').toUpperCase() }).select('name code status logoUrl websiteAccess onlineAdmission').lean();
  if (!school) return { error: [404, 'Website not found.'] };
  const acc = accessOf(school);
  if (!acc.enabled || school.status !== 'ACTIVE') return { error: [404, 'This website is not available.'] };
  const sub = await Subscription.findOne({ schoolId: school._id, status: { $in: ['ACTIVE', 'EXPIRED'] } }).sort({ endDate: -1 }).lean();
  if (!sub || new Date(sub.endDate).getTime() + GRACE_DAYS * 864e5 < Date.now()) return { error: [404, 'This website is not available.'] };
  return { school, acc };
}
const mediaUrl = (v) => (typeof v === 'string' && v.startsWith('media:') ? `/public/site-media/${v.slice(6)}` : v);
const resolveMedia = (v) => Array.isArray(v) ? v.map(resolveMedia) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveMedia(x)])) : mediaUrl(v);
async function withErpData(schoolId, sections) {
  const out = [];
  for (const s0 of sections || []) {
    const s = resolveMedia(s0);
    try {
      if (s.component === 'NEWS_EVENTS' && s.content?.source !== 'MANUAL') {
        const now = new Date(), lim = Math.min(20, Number(s.settings?.limit) || 6), show = s.settings?.show || 'all';
        const q = { schoolId }; if (show === 'upcoming') q.date = { $gte: new Date(now.getTime() - 864e5) }; if (show === 'recent') q.date = { $lt: now };
        const ev = await Event.find(q).sort(show === 'upcoming' ? { date: 1 } : { date: -1 }).limit(lim).select('name type date endDate description gallery').lean();
        s.erp = ev.map((e) => ({ id: e._id, title: e.name, date: e.date, endDate: e.endDate, type: e.type, text: str(e.description, 220), image: e.gallery?.length ? `/public/site-photo/event/${e._id}/0` : '' }));
      }
      if (s.component === 'GALLERY' && s.content?.source === 'EVENTS') {
        const ev = await Event.find({ schoolId, 'gallery.0': { $exists: true } }).sort({ date: -1 }).limit(12).select('name gallery').lean();
        const lim = Math.min(48, Number(s.settings?.limit) || 12);
        s.erp = ev.flatMap((e) => (e.gallery || []).map((_, i) => ({ image: `/public/site-photo/event/${e._id}/${i}`, caption: e.name, album: e.name }))).slice(0, lim);
      }
      if (s.component === 'FACULTY' && s.content?.source !== 'MANUAL') {
        const t = await Teacher.find({ schoolId, showOnWebsite: true, employmentStatus: { $ne: 'RELIEVED' } }).sort({ websiteOrder: 1, name: 1 }).limit(60).select('name websiteRole qualification photoUrl').lean();
        s.erp = t.map((x) => ({ name: x.name, role: x.websiteRole || '', text: x.qualification || '', image: x.photoUrl ? `/public/site-photo/staff/${x._id}` : '' }));
      }
    } catch { s.erp = []; }
    out.push(s);
  }
  return out;
}
export const publicSite = asyncHandler(async (req, res) => {
  const r = await publicSchool(req.params.code); if (r.error) throw new HttpError(...r.error);
  const site = await Website.findOne({ schoolId: r.school._id }).lean();
  const previewPage = req.query.preview ? readPreview(r.school._id, req.query.preview) : null;
  if (!site || (site.status !== 'LIVE' && !previewPage)) return ok(res, { offline: true, schoolName: r.school.name, logoUrl: site?.theme?.logoUrl || '' });
  const pages = await WebsitePage.find({ schoolId: r.school._id, ...(previewPage ? {} : { status: 'PUBLISHED' }) }).select('title slug isHome status').lean();
  const live = new Map(pages.map((p) => [p.slug, p]));
  const nav = (items) => (items || []).map((m) => ({ label: m.label, href: m.type === 'URL' ? m.url : (live.get(m.slug)?.isHome ? '' : m.slug), external: m.type === 'URL' && /^https?:/.test(m.url || ''), newTab: !!m.newTab, children: nav(m.children) }));
  const keep = (items) => (items || []).filter((m) => m.type === 'URL' || live.has(m.slug)).map((m) => ({ ...m, children: keep(m.children) }));
  ok(res, { schoolName: r.school.name, code: String(r.school.code).toLowerCase(), preview: !!previewPage, theme: resolveMedia(site.theme), header: site.header, footer: site.footer, seo: resolveMedia(site.seo), social: site.social, contact: site.contact,
    menus: { header: nav(keep(site.menus?.header)), footer: nav(keep(site.menus?.footer)) }, onlineAdmission: r.school.onlineAdmission?.enabled ? `/apply/${r.school.code}` : '' });
});
export const publicPage = asyncHandler(async (req, res) => {
  const r = await publicSchool(req.params.code); if (r.error) throw new HttpError(...r.error);
  const site = await Website.findOne({ schoolId: r.school._id }).select('status').lean();
  const previewPage = req.query.preview ? readPreview(r.school._id, req.query.preview) : null;
  if (!site || (site.status !== 'LIVE' && !previewPage)) throw new HttpError(404, 'This website is not online yet.');
  const slug = String(req.params.slug || '').toLowerCase();
  const page = await WebsitePage.findOne({ schoolId: r.school._id, ...(slug ? { slug } : { isHome: true }) }).lean();
  if (!page) throw new HttpError(404, 'Page not found.');
  const usePreview = previewPage && String(page._id) === previewPage;
  if (!usePreview && page.status !== 'PUBLISHED' && !previewPage) throw new HttpError(404, 'Page not found.');
  const src = usePreview || (previewPage && page.status !== 'PUBLISHED') ? { sections: page.draft.sections, sidebar: page.draft.sidebar, layout: page.layout, title: page.title } : page.published;
  ok(res, { title: src.title || page.title, slug: page.slug, isHome: page.isHome, layout: src.layout || page.layout, seo: resolveMedia(page.seo || {}), sections: await withErpData(r.school._id, src.sections), sidebar: await withErpData(r.school._id, src.sidebar), draft: !!usePreview });
});
const sendData = (res, mime, b64) => { const buf = Buffer.from(b64, 'base64'); res.set({ 'Content-Type': mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff' }); res.send(buf); };
export const publicMedia = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Not found.');
  const m = await WebsiteMedia.findById(req.params.id).select('+data mime name kind').lean();
  if (!m?.data) throw new HttpError(404, 'Not found.');
  if (m.kind === 'DOCUMENT') res.set('Content-Disposition', `inline; filename="${String(m.name || 'document').replace(/[^\w. -]/g, '')}"`);
  sendData(res, m.mime, m.data);
});
const fromDataUrl = (v) => /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(String(v || ''));
export const publicPhoto = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Not found.');
  let v;
  if (req.params.kind === 'event') { const e = await Event.findById(req.params.id).select('gallery schoolId').lean(); v = e?.gallery?.[Number(req.params.i) || 0]; }
  else if (req.params.kind === 'staff') { const t = await Teacher.findOne({ _id: req.params.id, showOnWebsite: true }).select('photoUrl').lean(); v = t?.photoUrl; }
  if (/^https:\/\//.test(v || '')) return res.redirect(302, v);
  const m = fromDataUrl(v); if (!m) throw new HttpError(404, 'Not found.');
  res.set('Cache-Control', 'public, max-age=3600'); res.set({ 'Content-Type': m[1], 'Cross-Origin-Resource-Policy': 'cross-origin' }); res.send(Buffer.from(m[2], 'base64'));
});
export const publicEnquiry = asyncHandler(async (req, res) => {
  const r = await publicSchool(req.params.code); if (r.error) throw new HttpError(...r.error);
  const b = req.body || {};
  if (b.website) return ok(res, {}, 'Thank you. We will contact you soon.', 201); // hidden field filled = bot
  const name = str(b.name, 80), phone = str(b.phone, 20).replace(/[^\d+]/g, ''), email = str(b.email, 120);
  if (name.length < 2) throw new HttpError(400, 'Please enter your name.');
  if (!/^\+?\d{10,13}$/.test(phone)) throw new HttpError(400, 'Please enter a valid mobile number.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid e-mail.');
  const type = b.type === 'ADMISSION' ? 'ADMISSION' : 'CONTACT';
  if (await WebsiteEnquiry.exists({ schoolId: r.school._id, phone, type, createdAt: { $gte: new Date(Date.now() - 864e5) } })) return ok(res, {}, 'We already have your request and will contact you soon.', 200);
  await WebsiteEnquiry.create({ schoolId: r.school._id, type, name, phone, email, className: str(b.className, 40), childName: str(b.childName, 80), message: str(b.message, 1000), page: str(b.page, 80), ip: req.ip });
  const branch = await Branch.findOne({ schoolId: r.school._id }).sort({ createdAt: 1 }).select('_id').lean();
  const admins = await User.find({ schoolId: r.school._id, role: { $in: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] }, isActive: { $ne: false } }).select('_id').lean();
  if (admins.length && branch) await Notification.create({ schoolId: r.school._id, branchId: branch._id, title: type === 'ADMISSION' ? 'New admission enquiry (website)' : 'New message from the website', body: `${name} · ${phone}${b.className ? ` · ${str(b.className, 40)}` : ''}`, audience: 'TARGETED', recipientUserIds: admins.map((a) => a._id), fromDate: new Date(), source: 'WEBSITE' }).catch(() => {});
  ok(res, {}, 'Thank you. We will contact you soon.', 201);
});

// Used by the website AI helpers (website.ai.js)
export const catalogFor = catalog;
export const cleanSectionsFor = cleanSections;
export const templateStateFor = templateState;
export const accessFor = accessOf;
