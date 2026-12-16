// Report card design (one per school) + AI suggestion from the logo colours + sample preview.
import ReportCardDesign from '../models/ReportCardDesign.js';
import School from '../models/School.js';
import { ClassRoom } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { buildReportCardPdf, DEFAULT_DESIGN, logoBuffer } from '../utils/reportCardPdf.js';
import { jpegSize } from '../utils/pdf.js';
import { gradeScale, gradeFor } from '../utils/grading.js';
import { generateJson } from '../ai/provider.js';

const HEX = /^#[0-9a-f]{6}$/i;
const LAYOUTS = ['classic', 'modern', 'minimal'];
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function cleanDesign(b, current = {}) {
  const d = {};
  if (b.logo !== undefined) {
    if (b.logo === '' || b.logo === null) d.logo = '';
    else {
      const buf = logoBuffer(b.logo);
      if (!buf) throw new HttpError(400, 'The logo must be a JPEG image.');
      if (buf.length > 300 * 1024) throw new HttpError(400, 'The logo is too large (max 300 KB). Please use a smaller image.');
      if (!jpegSize(buf)) throw new HttpError(400, 'The logo file could not be read. Please choose another image.');
      d.logo = b.logo;
    }
  }
  if (b.layout !== undefined) { if (!LAYOUTS.includes(b.layout)) throw new HttpError(400, 'Choose a layout: classic, modern or minimal.'); d.layout = b.layout; }
  for (const k of ['primaryColor', 'accentColor']) if (b[k] !== undefined) { if (!HEX.test(b[k])) throw new HttpError(400, 'Colours must look like #1447e6.'); d[k] = b[k].toLowerCase(); }
  if (b.title !== undefined) d.title = str(b.title, 40) || 'Progress Report';
  if (b.subtitle !== undefined) d.subtitle = str(b.subtitle, 90);
  if (b.remarksLabel !== undefined) d.remarksLabel = str(b.remarksLabel, 40) || 'Remarks';
  if (b.footerNote !== undefined) d.footerNote = str(b.footerNote, 110);
  for (const k of ['showRank', 'showAttendance', 'showGradeScale', 'showRemarks']) if (b[k] !== undefined) d[k] = !!b[k];
  if (b.signatures !== undefined) d.signatures = (Array.isArray(b.signatures) ? b.signatures : []).map((s) => str(s, 24)).filter(Boolean).slice(0, 4);
  return { ...current, ...d };
}

// GET /school/report-card/design
export const getDesign = asyncHandler(async (req, res) => {
  const d = await ReportCardDesign.findOne({ schoolId: req.user.schoolId }).lean();
  res.json({ success: true, data: { design: d || { ...DEFAULT_DESIGN, logo: '' }, saved: !!d } });
});

// PUT /school/report-card/design   (School Admin)
export const saveDesign = asyncHandler(async (req, res) => {
  const current = await ReportCardDesign.findOne({ schoolId: req.user.schoolId }).lean();
  const d = cleanDesign(req.body || {}, {});
  const doc = await ReportCardDesign.findOneAndUpdate({ schoolId: req.user.schoolId }, { $set: { ...d, updatedBy: req.user._id } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  res.json({ success: true, message: current ? 'Report card design saved.' : 'Report card design created.', data: { design: doc } });
});

const DESIGN_SCHEMA = { type: 'object', properties: {
  layout: { type: 'string', enum: LAYOUTS }, primaryColor: { type: 'string' }, accentColor: { type: 'string' }, title: { type: 'string' }, subtitle: { type: 'string' },
  remarksLabel: { type: 'string' }, signatures: { type: 'array', items: { type: 'string' } }, footerNote: { type: 'string' }, showRank: { type: 'boolean' }, showGradeScale: { type: 'boolean' }, reason: { type: 'string' },
}, required: ['layout', 'primaryColor', 'accentColor', 'title', 'reason'] };

// POST /school/report-card/design/suggest { logoColors: ['#hex', ...], logo? }   (School Admin) – AI proposal, not saved
export const suggestDesign = asyncHandler(async (req, res) => {
  const colors = (Array.isArray(req.body?.logoColors) ? req.body.logoColors : []).filter((c) => HEX.test(c)).slice(0, 6);
  const school = await School.findById(req.user.schoolId).select('name city state').lean();
  let boards = [];
  try { boards = await ClassRoom.distinct('board', { schoolId: req.user.schoolId }); } catch { /* not needed for the design */ }
  let out;
  try {
    out = await generateJson([
      { role: 'system', content: 'You are a graphic designer making a printable A4 school report card for an Indian school. Pick a professional design that matches the school logo colours: a dark, readable primary colour (good with white text, contrast 4.5:1) and an accent colour from the logo. If the logo colours are too light, darken them. Keep wording formal and short.' },
      { role: 'user', content: `School: ${school?.name || 'School'}${school?.city ? ', ' + school.city : ''}. Boards: ${boards.join(', ') || 'not set'}. Logo colours (most used first): ${colors.join(', ') || 'unknown'}.
Return: layout (classic = centred traditional, modern = coloured header band, minimal = clean), primaryColor and accentColor as #rrggbb, title (e.g. "Progress Report" / "Report Card"), subtitle (short motto-like line or "${[school?.city, school?.state].filter(Boolean).join(', ')}"), remarksLabel, signatures (3 labels), footerNote (one short line), showRank, showGradeScale, reason (one sentence why this suits the logo).` },
    ], DESIGN_SCHEMA, { maxTokens: 600, temperature: 0.4 });
  } catch {
    out = null; // AI not available: fall back to the logo colours
  }
  const base = out || { layout: 'modern', primaryColor: colors[0] || DEFAULT_DESIGN.primaryColor, accentColor: colors[1] || DEFAULT_DESIGN.accentColor, title: 'Progress Report', reason: 'Made from your logo colours (AI was not available).' };
  let design;
  try { design = cleanDesign({ ...base, primaryColor: HEX.test(base.primaryColor) ? base.primaryColor : colors[0] || DEFAULT_DESIGN.primaryColor, accentColor: HEX.test(base.accentColor) ? base.accentColor : colors[1] || DEFAULT_DESIGN.accentColor, layout: LAYOUTS.includes(base.layout) ? base.layout : 'modern' }, { ...DEFAULT_DESIGN }); }
  catch { design = { ...DEFAULT_DESIGN }; }
  design.aiReason = str(base.reason, 200);
  res.json({ success: true, data: { design, ai: !!out } });
});

// POST /school/report-card/preview { design }  → sample PDF with made-up marks (nothing saved)
export const previewDesign = asyncHandler(async (req, res) => {
  const saved = await ReportCardDesign.findOne({ schoolId: req.user.schoolId }).lean();
  const design = cleanDesign(req.body?.design || {}, { ...DEFAULT_DESIGN, ...(saved || {}) });
  const school = await School.findById(req.user.schoolId).select('name city state').lean();
  const board = 'CBSE';
  const subj = [['English', 78], ['Mathematics', 91], ['Science', 84], ['Social Science', 72], ['Tamil', 88]];
  const subjects = subj.map(([subject, marks]) => ({ subject, maxMarks: 100, passMarks: 33, marks, absent: false, grade: gradeFor(board, marks, 100), pass: true }));
  const total = subj.reduce((a, [, m]) => a + m, 0);
  const buf = buildReportCardPdf({
    school, exam: { name: 'Term 1 Examination', term: 'Term 1', startDate: new Date() }, cls: { name: 'Class 5', section: 'A' }, year: '2026-27', outOf: 32, scale: gradeScale(board), design,
    cards: [{ name: 'Sample Student', rollNo: '12', admissionNo: 'A-1024', subjects, total, max: 500, percentage: +(total / 5).toFixed(2), grade: gradeFor(board, total, 500), result: 'PASS', rank: 3, attendance: { present: 92, total: 98 }, remark: 'A cheerful and hard-working student. Shows great interest in Mathematics; can improve handwriting and reading speed.' }],
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="Report-card-preview.pdf"');
  res.end(buf);
});
