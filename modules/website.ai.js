// School Website Builder – AI helpers: write a section, build a whole page, suggest a template, write Google (SEO) text.
// Every answer is checked and cleaned like a normal save; if the AI is not available a simple ready-made suggestion is returned (ai: false).
import { asyncHandler } from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { generateJson } from '../ai/provider.js';
import { checkLimit, record } from '../ai/ai.controller.js';
import { Student, Teacher, ClassRoom } from '../models/academic.models.js';
import { Website, WebsitePage } from '../models/website.models.js';
import { COMPONENTS, TEMPLATES, SAMPLE_IMAGES } from '../config/website.js';
import { catalogFor, cleanSectionsFor, templateStateFor, accessFor } from './website.controller.js';

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const LANG = { en: 'English', ta: 'Tamil', both: 'English, with a short Tamil line under each heading' };
const TEXT_TYPES = new Set(['text', 'textarea', 'number']);
const SKIP_KEYS = new Set(['videoUrl', 'url', 'query', 'source', 'useOnlineForm', 'showForm', 'classes']);
const SAFETY = 'Write honest, warm, professional website text for an Indian school. Never invent awards, ranks, results, fees, dates, phone numbers, names of real people or numbers you were not given; where a number is unknown write wording without a number (or use the sample numbers given). No emojis except in "icon" fields. Keep it simple for parents.';

async function facts(req) {
  const sid = req.user.schoolId;
  const safe = (fn, d) => Promise.resolve().then(fn).catch(() => d);
  const [students, teachers, boards, site] = await Promise.all([
    safe(() => Student.countDocuments({ schoolId: sid, status: 'ACTIVE' }), 0),
    safe(() => Teacher.countDocuments({ schoolId: sid, employmentStatus: { $ne: 'RELIEVED' } }), 0),
    safe(() => ClassRoom.find({ schoolId: sid }).select('board').lean().then((l) => [...new Set(l.map((c) => c.board))]), []),
    Website.findOne({ schoolId: sid }).select('aiProfile contact').lean(),
  ]);
  const s = req.site.school;
  return { name: s.name, address: site?.contact?.address || s.address || '', boards: (boards || []).filter(Boolean).join(', '), students, teachers,
    about: str(req.body?.about || site?.aiProfile?.about, 1500), onlineAdmission: !!s.onlineAdmission?.enabled };
}
const factText = (f) => [`School: ${f.name}`, f.address && `Location: ${f.address}`, f.boards && `Board(s): ${f.boards}`, f.students && `About ${f.students} students`, f.teachers && `${f.teachers} staff`, f.about && `About the school (from the school): ${f.about}`].filter(Boolean).join('\n');
async function saveAbout(req) {
  const about = str(req.body?.about, 1500);
  if (about) await Website.updateOne({ schoolId: req.user.schoolId }, { $set: { aiProfile: { about, updatedAt: new Date() } } });
}

/** JSON schema of the words of one component (pictures and links are kept from the page). */
function textSchema(code) {
  const props = {};
  for (const [k, , type, sub] of COMPONENTS[code].fields) {
    if (SKIP_KEYS.has(k)) continue;
    if (TEXT_TYPES.has(type)) props[k] = { type: type === 'number' ? 'number' : 'string' };
    else if (type === 'list') {
      const ip = {}; for (const [sk, , st] of sub) if (TEXT_TYPES.has(st) && !SKIP_KEYS.has(sk)) ip[sk] = { type: st === 'number' ? 'number' : 'string' };
      if (Object.keys(ip).length) props[k] = { type: 'array', items: { type: 'object', properties: ip } };
    }
  }
  return { type: 'object', properties: props };
}
const fieldGuide = (code) => COMPONENTS[code].fields.filter(([k, , t]) => !SKIP_KEYS.has(k) && (TEXT_TYPES.has(t) || t === 'list')).map(([k, label, t, sub]) => t === 'list' ? `${k}: list of items, each with ${sub.filter(([sk, , st]) => TEXT_TYPES.has(st) && !SKIP_KEYS.has(sk)).map(([sk, sl]) => `${sk} (${sl})`).join(', ')}` : `${k} (${label})`).join('; ');

/** Put AI words into a section's content, keeping pictures / links / settings already there. */
function mergeWords(code, current = {}, words = {}) {
  const out = { ...current };
  for (const [k, , type, sub] of COMPONENTS[code].fields) {
    if (SKIP_KEYS.has(k) || words[k] === undefined) continue;
    if (TEXT_TYPES.has(type)) out[k] = type === 'number' ? Number(words[k]) || 0 : str(words[k], 3000);
    else if (type === 'list' && Array.isArray(words[k])) {
      const old = Array.isArray(current[k]) ? current[k] : [];
      out[k] = words[k].slice(0, 12).map((w, i) => { const item = { ...(old[i] || (old.length ? { ...old[i % old.length] } : {})) };
        for (const [sk, , st] of sub) if (TEXT_TYPES.has(st) && w?.[sk] !== undefined) item[sk] = st === 'number' ? Number(w[sk]) || 0 : str(w[sk], 1500);
        return item; });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 1. write one section
export const aiSection = asyncHandler(async (req, res) => {
  const code = req.body?.component;
  if (!COMPONENTS[code]) throw new HttpError(400, 'Choose a section first.');
  const used = await checkLimit(req);
  await saveAbout(req);
  const f = await facts(req);
  const current = req.body?.current && typeof req.body.current === 'object' ? req.body.current : COMPONENTS[code].defaults;
  const lang = LANG[req.body?.language] || LANG.en;
  let words = null;
  try {
    words = await generateJson([
      { role: 'system', content: `${SAFETY}\nYou write the content of one website section of type "${COMPONENTS[code].name}" (layout style: ${str(req.body?.style, 40) || 'default'}). Fill these fields: ${fieldGuide(code)}. Headings under 8 words, sub-headings under 22 words, paragraphs 2–4 short sentences separated by a new line. Lists: 3–6 items unless the current content has a different number. Language: ${lang}. Return JSON only.` },
      { role: 'user', content: `${factText(f)}\nPage: ${str(req.body?.pageTitle, 80) || 'Home'}\nCurrent content (improve or replace it): ${JSON.stringify(current).slice(0, 2500)}\nWhat the school wants: ${str(req.body?.instruction, 400) || 'Write fresh, professional content for this section.'}` },
    ], textSchema(code), { maxTokens: 1200, check: (o) => o && typeof o === 'object' && Object.keys(o).length > 0 });
  } catch { words = null; }
  const ai = !!words;
  if (!words) words = fallbackWords(code, f);
  await record(req, 'WEBSITE_AI');
  res.json({ success: true, data: { content: mergeWords(code, current, words), ai, usage: { used: used + 1 } } });
});
function fallbackWords(code, f) {
  const n = f.name;
  const m = {
    BANNER: { title: `Welcome to ${n}`, subtitle: 'A caring school where every child learns, grows and shines.' },
    SLIDER: { slides: [{ title: `Welcome to ${n}`, subtitle: 'Learning with care and values' }, { title: 'Admissions open', subtitle: 'Enquire today for the new academic year' }, { title: 'Learning beyond books', subtitle: 'Sports, arts and activities for every child' }] },
    TEXT: { eyebrow: 'About us', title: `Why parents choose ${n}`, text: 'Our teachers know every child by name and help them learn at their own pace.\nWe balance strong academics with sports, arts and values.' },
    ADMISSION: { title: 'Admissions are open', text: 'Enquire today. Our team will call you back and help you with the next steps.' },
    CONTACT: { title: 'Contact us', text: 'We are happy to answer your questions. Call, write or visit us.' },
  };
  return m[code] || { title: COMPONENTS[code].defaults.title || COMPONENTS[code].name };
}

// ---------------------------------------------------------------- 2. build a whole page
const PAGE_KEYS = ['BANNER', 'SLIDER', 'TEXT', 'FEATURES', 'COUNTERS', 'TESTIMONIALS', 'NEWS_EVENTS', 'FACULTY', 'GALLERY', 'CAROUSEL', 'PORTFOLIO', 'ADMISSION', 'CONTACT', 'MAP', 'FAQ', 'DOCUMENTS', 'VIDEO'];
const PIC = { BANNER: SAMPLE_IMAGES.campus, TEXT: SAMPLE_IMAGES.classroom, ADMISSION: SAMPLE_IMAGES.kids };
export const aiPage = asyncHandler(async (req, res) => {
  const acc = req.site.acc;
  if (acc.type !== 'DYNAMIC') throw new HttpError(403, 'Building pages with AI needs a Dynamic website.');
  const purpose = str(req.body?.purpose, 120);
  if (!purpose) throw new HttpError(400, 'Tell the AI what this page is for, e.g. "Hostel facilities".');
  const used = await checkLimit(req);
  await saveAbout(req);
  const f = await facts(req);
  const cat = await catalogFor();
  const avail = PAGE_KEYS.filter((k) => cat.components[k] && !cat.components[k].disabled);
  const styles = Object.fromEntries(avail.map((k) => [k, cat.components[k].styles.filter((s) => !s.disabled && (!s.premium || acc.premiumComponents)).map((s) => s.code)]));
  const lang = LANG[req.body?.language] || LANG.en;
  const itemProps = { title: { type: 'string' }, text: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, q: { type: 'string' }, a: { type: 'string' }, label: { type: 'string' }, value: { type: 'number' }, suffix: { type: 'string' }, icon: { type: 'string' }, category: { type: 'string' }, subtitle: { type: 'string' } };
  const schema = { type: 'object', properties: { title: { type: 'string' }, seoTitle: { type: 'string' }, seoDescription: { type: 'string' }, sections: { type: 'array', items: { type: 'object', properties: {
    component: { type: 'string' }, style: { type: 'string' }, eyebrow: { type: 'string' }, title: { type: 'string' }, subtitle: { type: 'string' }, text: { type: 'string' }, buttonLabel: { type: 'string' }, items: { type: 'array', items: { type: 'object', properties: itemProps } } } } } } };
  let out = null;
  try {
    out = await generateJson([
      { role: 'system', content: `${SAFETY}\nYou are a school website designer. Plan one web page as 4–7 sections in a good reading order (usually a BANNER or SLIDER first and an ADMISSION or CONTACT call-to-action last). Allowed components and their styles: ${JSON.stringify(styles)}. For each section give component, style, and its words: eyebrow, title, subtitle, text (2–4 short sentences, new line between paragraphs), buttonLabel, and items for lists (FEATURES: icon emoji + title + text; COUNTERS: value + suffix + label using only the numbers given; TESTIMONIALS: name, role, text – write them as clearly sample wording such as "Parent of a Class 3 student"; FAQ: q + a; SLIDER: title + subtitle per slide; NEWS_EVENTS / FACULTY / GALLERY / MAP need only a title because they fill from school data). Also suggest the page title and a Google title (max 60 characters) and description (max 155). Language: ${lang}. Return JSON only.` },
      { role: 'user', content: `${factText(f)}\nThis page is for: ${purpose}\nExtra wishes: ${str(req.body?.instruction, 400) || 'none'}` },
    ], schema, { maxTokens: 2600, check: (o) => Array.isArray(o?.sections) && o.sections.filter((s) => avail.includes(s?.component)).length >= 2 });
  } catch { out = null; }
  const ai = !!out;
  if (!out) out = fallbackPage(purpose, f);
  const raw = (out.sections || []).filter((s) => avail.includes(s?.component)).slice(0, 9).map((s) => toSection(s, styles));
  const sections = cleanSectionsFor(raw, acc, cat);
  await record(req, 'WEBSITE_AI');
  res.json({ success: true, data: { title: str(out.title, 80) || purpose, seo: { title: str(out.seoTitle, 70), description: str(out.seoDescription, 170) }, sections, ai, usage: { used: used + 1 } } });
});
function toSection(s, styles) {
  const code = s.component, comp = COMPONENTS[code];
  const style = styles[code].includes(s.style) ? s.style : styles[code][0];
  const listField = comp.fields.find(([, , t]) => t === 'list');
  const words = { eyebrow: s.eyebrow, title: s.title, subtitle: s.subtitle, text: s.text, buttonLabel: s.buttonLabel };
  if (listField && Array.isArray(s.items) && s.items.length) words[listField[0]] = s.items;
  const base = JSON.parse(JSON.stringify(comp.defaults));
  if (PIC[code] && !base.image) base.image = PIC[code];
  Object.keys(words).forEach((k) => words[k] === undefined && delete words[k]);
  return { component: code, style, content: mergeWords(code, base, words), settings: { ...comp.defaultSettings }, design: { animation: 'fade-up', paddingY: 'md', ...(code === 'COUNTERS' ? { background: 'primary' } : code === 'TESTIMONIALS' ? { background: 'soft' } : {}) } };
}
function fallbackPage(purpose, f) {
  return { title: purpose, seoTitle: `${purpose} | ${f.name}`.slice(0, 60), seoDescription: `${purpose} at ${f.name}. Learn more and contact us.`.slice(0, 155), sections: [
    { component: 'BANNER', style: 'hero-center', title: purpose, subtitle: `${purpose} at ${f.name}`, buttonLabel: '' },
    { component: 'TEXT', style: 'image-right', eyebrow: purpose, title: `About our ${purpose.toLowerCase()}`, text: `Describe your ${purpose.toLowerCase()} here.\nAdd what makes it special for students and parents.` },
    { component: 'FEATURES', style: 'cards', title: 'Highlights' },
    { component: 'FAQ', style: 'accordion', title: 'Questions parents ask' },
    { component: 'ADMISSION', style: 'cta-banner', title: 'Have a question?', text: 'Send an enquiry and our team will call you back.' },
  ] };
}

// ---------------------------------------------------------------- 3. suggest a template
export const aiTemplate = asyncHandler(async (req, res) => {
  const acc = req.site.acc;
  const used = await checkLimit(req);
  await saveAbout(req);
  const f = await facts(req);
  const cat = await catalogFor();
  const list = cat.templates.map((t) => ({ code: t.code, name: t.name, about: t.about, tier: t.tier, colours: [t.theme.primary, t.theme.accent], fonts: `${t.theme.headingFont}/${t.theme.font}`, locked: templateStateFor(t, acc) }));
  let out = null;
  try {
    out = await generateJson([
      { role: 'system', content: 'You help an Indian school choose a website template. Pick the 3 best templates from the list for this school (prefer ones that are not locked, but you may include one locked premium template if it fits much better). For each give "why" in one sentence parents would understand, and optionally a better main colour and accent colour (hex, dark enough for white text on the main colour) matching the school\'s identity if described. Return JSON only.' },
      { role: 'user', content: `${factText(f)}\nWishes: ${str(req.body?.instruction, 300) || 'professional and welcoming'}\nTemplates: ${JSON.stringify(list)}` },
    ], { type: 'object', properties: { suggestions: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, why: { type: 'string' }, primary: { type: 'string' }, accent: { type: 'string' } } } } } },
    { maxTokens: 700, check: (o) => Array.isArray(o?.suggestions) && o.suggestions.some((s) => TEMPLATES.some((t) => t.code === s?.code)) });
  } catch { out = null; }
  const ai = !!out;
  const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : '');
  let sug = (out?.suggestions || []).filter((s, i, a) => TEMPLATES.some((t) => t.code === s?.code) && a.findIndex((x) => x.code === s.code) === i).slice(0, 3);
  if (!sug.length) sug = fallbackTemplates(`${f.about} ${req.body?.instruction || ''} ${f.boards}`);
  await record(req, 'WEBSITE_AI');
  res.json({ success: true, data: { ai, usage: { used: used + 1 }, suggestions: sug.map((s) => { const t = cat.templates.find((x) => x.code === s.code);
    return { code: t.code, name: t.name, tier: t.tier, theme: t.theme, header: t.header, footer: t.footer, menu: t.menu, recipe: t.recipe, about: t.about, locked: templateStateFor(t, acc), why: str(s.why, 220) || t.about, primary: hex(s.primary), accent: hex(s.accent) }; }) } });
});
function fallbackTemplates(text) {
  const t = String(text).toLowerCase(), pick = [];
  if (/play|pre-?primary|kinder|nursery|montessori|kids/.test(t)) pick.push('little-steps');
  if (/international|igcse|ib\b|global|cambridge/.test(t)) pick.push('global-international');
  if (/cbse|icse/.test(t)) pick.push('cbse-academy');
  if (/science|stem|robot|lab/.test(t)) pick.push('science-spark');
  if (/board|hostel|residential/.test(t)) pick.push('residential-hills');
  if (/art|music|dance|culture/.test(t)) pick.push('arts-culture');
  if (/heritage|tradition|since 19|old/.test(t)) pick.push('classic-heritage');
  for (const c of ['modern-campus', 'green-valley', 'classic-heritage']) if (!pick.includes(c)) pick.push(c);
  return pick.slice(0, 3).map((code) => ({ code, why: TEMPLATES.find((x) => x.code === code).about }));
}

// ---------------------------------------------------------------- 4. Google title + description for a page
export const aiSeo = asyncHandler(async (req, res) => {
  const page = await WebsitePage.findOne({ _id: req.body?.pageId, schoolId: req.user.schoolId }).lean();
  if (!page) throw new HttpError(404, 'Page not found.');
  const used = await checkLimit(req);
  const f = await facts(req);
  const words = (page.draft?.sections || []).map((s) => [s.content?.title, s.content?.subtitle, s.content?.text].filter(Boolean).join(' ')).join(' ').slice(0, 2000);
  let out = null;
  try {
    out = await generateJson([
      { role: 'system', content: 'Write a Google search title (max 60 characters, include the school name and the page topic, and the city if known) and a meta description (120–155 characters, plain, inviting, no quotes, no emojis) for a school web page. Return JSON only.' },
      { role: 'user', content: `${factText(f)}\nPage: ${page.title}${page.isHome ? ' (home page)' : ''}\nPage text: ${words}` },
    ], { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' } } }, { maxTokens: 300, check: (o) => o?.title && o?.description });
  } catch { out = null; }
  const ai = !!out;
  const city = (f.address.split(',').map((x) => x.trim()).filter(Boolean).slice(-1)[0] || '').replace(/\d+/g, '').trim();
  if (!out) out = { title: page.isHome ? `${f.name}${city ? ' – ' + city : ''}` : `${page.title} | ${f.name}`, description: `${page.isHome ? f.name : page.title + ' at ' + f.name}${city ? ', ' + city : ''}. Admissions, academics, facilities and school news.` };
  await record(req, 'WEBSITE_AI');
  res.json({ success: true, data: { title: str(out.title, 70), description: str(out.description, 170), ai, usage: { used: used + 1 } } });
});
