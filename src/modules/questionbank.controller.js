// AI question papers: teachers add textbook chapters (PDF → text), the AI writes questions from the chapter text,
// the teacher picks questions into a paper, and prints it as a PDF (with an optional answer key).
import mongoose from 'mongoose';
import { ClassRoom, Subject } from '../models/academic.models.js';
import { ChapterMaterial, QuestionPaper } from '../models/exam-extra.models.js';
import School from '../models/School.js';
import ReportCardDesign from '../models/ReportCardDesign.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { generateJson, readPdfWithAI } from '../ai/provider.js';
import { Pdf, hexToRgb, textWidth, wrapText } from '../utils/pdf.js';
import { logoBuffer } from '../utils/reportCardPdf.js';

const quiet = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
const isId = (v) => mongoose.isValidObjectId(v);
const str = (v, n) => String(v ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, n);
const MAX_TEXT = 120000;
const TYPES = { mcq: 'Multiple choice', fill: 'Fill in the blanks', truefalse: 'True or false', short: 'Short answer', long: 'Long answer' };
const DEFAULT_MARKS = { mcq: 1, fill: 1, truefalse: 1, short: 2, long: 5 };
const staffOnly = (req) => { if (!['SCHOOL_ADMIN', 'TEACHER'].includes(req.user.role)) throw new HttpError(403, 'Question papers are for teachers and the school admin.'); };
const where = (req, extra = {}) => ({ schoolId: req.user.schoolId, ...branchFilter(req), ...extra });

async function names(req, items) {
  const cls = new Map((await ClassRoom.find({ schoolId: req.user.schoolId, _id: { $in: items.map((i) => i.classId).filter(Boolean) } }).select('name section').lean()).map((c) => [String(c._id), `${c.name}${c.section ? ' ' + c.section : ''}`]));
  const sub = new Map((await Subject.find({ schoolId: req.user.schoolId, _id: { $in: items.map((i) => i.subjectId).filter(Boolean) } }).select('name').lean()).map((s) => [String(s._id), s.name]));
  return items.map((i) => ({ ...i, className: cls.get(String(i.classId)) || '', subject: sub.get(String(i.subjectId)) || '' }));
}

// ---------------------------------------------------------------- chapters
// GET /school/question-bank/chapters?classId=&subjectId=
export const listChapters = asyncHandler(async (req, res) => {
  staffOnly(req);
  const f = where(req);
  if (isId(req.query.classId)) f.classId = req.query.classId;
  if (isId(req.query.subjectId)) f.subjectId = req.query.subjectId;
  const items = await ChapterMaterial.find(f).select('-text').sort({ createdAt: -1 }).limit(200).lean();
  res.json({ success: true, data: { items: await names(req, items) } });
});

// POST /school/question-bank/chapters { classId, subjectId, chapter, text?, pdfBase64?, fileName, pages }
// text = taken out of the PDF in the browser; pdfBase64 = scanned PDF for the AI to read (≤ 8 MB)
export const addChapter = asyncHandler(async (req, res) => {
  staffOnly(req);
  const b = req.body || {};
  const chapter = str(b.chapter, 120);
  if (chapter.length < 2) throw new HttpError(400, 'Enter the chapter name (e.g. "Chapter 3 – Fractions").');
  if (b.classId && !isId(b.classId)) throw new HttpError(400, 'Choose a valid class.');
  if (b.subjectId && !isId(b.subjectId)) throw new HttpError(400, 'Choose a valid subject.');
  let text = String(b.text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  let source = 'TEXT';
  if (text.length < 300 && b.pdfBase64) {
    const raw = String(b.pdfBase64).replace(/^data:application\/pdf;base64,/, '');
    if (raw.length > 11 * 1024 * 1024) throw new HttpError(400, 'This PDF is too large for AI reading (max 8 MB). Split the chapter into smaller files.');
    text = await readPdfWithAI(raw);
    source = 'AI_READ';
  }
  if (text.length < 300) throw new HttpError(400, 'Could not find enough text in this PDF. If it is a scanned book, add the Claude AI key so the AI can read it, or upload a text PDF.');
  const doc = await ChapterMaterial.create({
    schoolId: req.user.schoolId, branchId: req.user.branchId || (await ClassRoom.findById(b.classId).select('branchId').lean())?.branchId || req.user.schoolId,
    classId: b.classId || undefined, subjectId: b.subjectId || undefined, chapter, fileName: str(b.fileName, 120), pages: Number(b.pages) || undefined,
    text: text.slice(0, MAX_TEXT), chars: Math.min(text.length, MAX_TEXT), source, createdBy: req.user._id,
  });
  const { text: _t, ...out } = doc.toObject ? doc.toObject() : doc;
  res.status(201).json({ success: true, message: `Chapter added (${Math.round(out.chars / 1000)}k characters${text.length > MAX_TEXT ? ', long chapter shortened' : ''}).`, data: { chapter: out } });
});

// DELETE /school/question-bank/chapters/:id
export const deleteChapter = asyncHandler(async (req, res) => {
  staffOnly(req);
  if (!isId(req.params.id)) throw new HttpError(404, 'Chapter not found.');
  const r = await ChapterMaterial.deleteOne(where(req, { _id: req.params.id }));
  if (!r.deletedCount) throw new HttpError(404, 'Chapter not found.');
  res.json({ success: true, message: 'Chapter removed.' });
});

// ---------------------------------------------------------------- AI questions
const Q_SCHEMA = { type: 'object', properties: { questions: { type: 'array', items: { type: 'object', properties: {
  type: { type: 'string', enum: Object.keys(TYPES) }, question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'string' }, chapter: { type: 'string' }, difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
}, required: ['type', 'question', 'answer'] } } }, required: ['questions'] };

// POST /school/question-bank/generate { chapterIds:[], counts:{ mcq, fill, truefalse, short, long }, difficulty, language }
export const generateQuestions = asyncHandler(async (req, res) => {
  staffOnly(req);
  const ids = (Array.isArray(req.body?.chapterIds) ? req.body.chapterIds : []).filter(isId).slice(0, 6);
  if (!ids.length) throw new HttpError(400, 'Choose at least one chapter.');
  const counts = Object.fromEntries(Object.keys(TYPES).map((k) => [k, Math.max(0, Math.min(15, Number(req.body?.counts?.[k]) || 0))]));
  const total = Object.values(counts).reduce((a, n) => a + n, 0);
  if (!total) throw new HttpError(400, 'Choose how many questions of each type you want.');
  if (total > 40) throw new HttpError(400, 'Ask for at most 40 questions at a time.');
  const chapters = await ChapterMaterial.find(where(req, { _id: { $in: ids } })).lean();
  if (!chapters.length) throw new HttpError(404, 'Chapters not found.');
  const per = Math.floor(30000 / chapters.length);
  const material = chapters.map((c) => `### ${c.chapter}\n${c.text.slice(0, per)}`).join('\n\n');
  const [cls] = await names(req, [{ classId: chapters[0].classId, subjectId: chapters[0].subjectId }]);
  const difficulty = ['easy', 'medium', 'hard', 'mixed'].includes(req.body?.difficulty) ? req.body.difficulty : 'mixed';
  const lang = req.body?.language === 'ta' ? 'Tamil' : req.body?.language === 'same' ? 'the same language as the chapter' : 'English';
  const want = Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${TYPES[k]} (type "${k}")`).join(', ');
  const out = await generateJson([
    { role: 'system', content: `You are an experienced Indian school teacher setting an exam paper for ${cls.className || 'the class'}${cls.subject ? ' – ' + cls.subject : ''}. Write questions ONLY from the CHAPTER TEXT given – every answer must be found in or follow directly from it. Clear, exam-style wording, one correct answer, age-appropriate. mcq: exactly 4 options and "answer" is the exact correct option text. fill: use "_____" for the blank. truefalse: answer "True" or "False". short: answer in 1-3 sentences. long: answer as key points. Set "chapter" to the chapter heading the question comes from. Difficulty: ${difficulty}. Write in ${lang}. Do not repeat questions.` },
    { role: 'user', content: `Make: ${want}.\n\nCHAPTER TEXT:\n${material}` },
  ], Q_SCHEMA, { maxTokens: 6000, temperature: 0.5, check: (o) => (o?.questions || []).length >= Math.min(total, 3) });
  const seen = new Set();
  const questions = (out?.questions || []).map((q, i) => {
    const type = TYPES[q.type] ? q.type : 'short';
    let options = type === 'mcq' ? (q.options || []).map((o) => str(o, 160)).filter(Boolean).slice(0, 4) : [];
    let answer = str(q.answer, 1200);
    if (type === 'mcq' && /^[A-D]$/i.test(answer) && options.length === 4) answer = options['ABCD'.indexOf(answer.toUpperCase())];
    return { id: `q${Date.now().toString(36)}${i}`, type, question: str(q.question, 600), options, answer, chapter: str(q.chapter, 120), difficulty: q.difficulty || '', marks: DEFAULT_MARKS[type] };
  }).filter((q) => q.question && q.answer && (q.type !== 'mcq' || (q.options.length === 4 && q.options.includes(q.answer))) && !seen.has(q.question.toLowerCase()) && seen.add(q.question.toLowerCase()));
  if (!questions.length) throw new HttpError(502, 'The AI could not write questions from these chapters. Please try again.');
  res.json({ success: true, data: { questions } });
});

// ---------------------------------------------------------------- papers
function cleanPaper(b) {
  const title = str(b.title, 120);
  if (title.length < 3) throw new HttpError(400, 'Give the paper a title (e.g. "Term 1 – Science").');
  const sections = (Array.isArray(b.sections) ? b.sections : []).slice(0, 8).map((s) => ({
    title: str(s.title, 80) || 'Section',
    questions: (Array.isArray(s.questions) ? s.questions : []).slice(0, 60).map((q) => ({
      type: TYPES[q.type] ? q.type : 'short', question: str(q.question, 600), options: (q.options || []).map((o) => str(o, 160)).filter(Boolean).slice(0, 6), answer: str(q.answer, 1200), chapter: str(q.chapter, 120),
      marks: Math.max(0.5, Math.min(50, Number(q.marks) || 1)),
    })).filter((q) => q.question),
  })).filter((s) => s.questions.length);
  if (!sections.length) throw new HttpError(400, 'Add at least one question to the paper.');
  return {
    title, sections, totalMarks: sections.reduce((a, s) => a + s.questions.reduce((x, q) => x + q.marks, 0), 0),
    classId: isId(b.classId) ? b.classId : undefined, subjectId: isId(b.subjectId) ? b.subjectId : undefined, examId: isId(b.examId) ? b.examId : undefined,
    durationMinutes: Math.max(0, Math.min(300, Number(b.durationMinutes) || 0)) || undefined, instructions: str(b.instructions, 600), chapterIds: (b.chapterIds || []).filter(isId),
  };
}
export const listPapers = asyncHandler(async (req, res) => {
  staffOnly(req);
  const items = await QuestionPaper.find(where(req)).select('title classId subjectId totalMarks durationMinutes createdAt sections.questions.type').sort({ createdAt: -1 }).limit(100).lean();
  res.json({ success: true, data: { items: (await names(req, items)).map(({ sections, ...p }) => ({ ...p, questions: (sections || []).reduce((a, s) => a + s.questions.length, 0) })) } });
});
export const getPaper = asyncHandler(async (req, res) => {
  staffOnly(req);
  const p = isId(req.params.id) && await QuestionPaper.findOne(where(req, { _id: req.params.id })).lean();
  if (!p) throw new HttpError(404, 'Question paper not found.');
  res.json({ success: true, data: { paper: (await names(req, [p]))[0] } });
});
export const savePaper = asyncHandler(async (req, res) => {
  staffOnly(req);
  const data = cleanPaper(req.body || {});
  let doc;
  if (req.params.id) {
    doc = isId(req.params.id) && await QuestionPaper.findOneAndUpdate(where(req, { _id: req.params.id }), { $set: data }, { new: true }).lean();
    if (!doc) throw new HttpError(404, 'Question paper not found.');
  } else {
    const branchId = req.user.branchId || (data.classId && (await ClassRoom.findById(data.classId).select('branchId').lean())?.branchId) || req.user.schoolId;
    doc = await QuestionPaper.create({ ...data, schoolId: req.user.schoolId, branchId, createdBy: req.user._id });
    doc = doc.toObject ? doc.toObject() : doc;
  }
  res.status(req.params.id ? 200 : 201).json({ success: true, message: `Question paper saved (${doc.totalMarks} marks).`, data: { paper: doc } });
});
export const deletePaper = asyncHandler(async (req, res) => {
  staffOnly(req);
  const r = isId(req.params.id) ? await QuestionPaper.deleteOne(where(req, { _id: req.params.id })) : { deletedCount: 0 };
  if (!r.deletedCount) throw new HttpError(404, 'Question paper not found.');
  res.json({ success: true, message: 'Question paper deleted.' });
});

// GET /school/question-papers/:id/pdf?answers=1
export const paperPdf = asyncHandler(async (req, res) => {
  staffOnly(req);
  const p = isId(req.params.id) && await QuestionPaper.findOne(where(req, { _id: req.params.id })).lean();
  if (!p) throw new HttpError(404, 'Question paper not found.');
  const [named] = await names(req, [p]);
  const school = await School.findById(req.user.schoolId).select('name city').lean();
  const design = await quiet(() => ReportCardDesign.findOne({ schoolId: req.user.schoolId }).select('logo primaryColor').lean(), null);
  const answers = req.query.answers === '1';
  const P = hexToRgb(design?.primaryColor);
  const pdf = new Pdf();
  const W = 595, M = 44, BOTTOM = 800;
  let y = 40;
  const logo = logoBuffer(design?.logo);
  if (logo && pdf.image(M, 30, 48, 48, logo)) { /* logo on the left */ }
  pdf.text(W / 2, 48, school?.name || 'School', { size: 16, bold: true, color: P, align: 'center' });
  pdf.text(W / 2, 66, `${p.title}${answers ? ' – ANSWER KEY' : ''}`, { size: 12, bold: true, align: 'center' });
  y = 84;
  const meta = [named.className && `Class: ${named.className}`, named.subject && `Subject: ${named.subject}`, p.durationMinutes && `Time: ${p.durationMinutes >= 60 ? `${Math.floor(p.durationMinutes / 60)} hr${p.durationMinutes % 60 ? ' ' + (p.durationMinutes % 60) + ' min' : ''}` : p.durationMinutes + ' min'}`, `Max marks: ${p.totalMarks}`].filter(Boolean);
  pdf.text(W / 2, y, meta.join('     '), { size: 10, color: [71, 85, 105], align: 'center' });
  y += 12; pdf.line(M, y, W - M, y, P); y += 8;
  if (!answers) { pdf.text(M, y + 12, 'Name: ______________________________    Roll no: ________', { size: 10 }); y += 26; }
  if (p.instructions && !answers) { for (const l of wrapText(`Instructions: ${p.instructions}`, W - 2 * M, 9.5).slice(0, 4)) { pdf.text(M, y + 10, l, { size: 9.5, color: [71, 85, 105] }); y += 13; } y += 6; }
  const need = (h) => { if (y + h > BOTTOM) { pdf.addPage(); y = 44; } };
  let n = 0;
  for (const s of p.sections) {
    const sm = s.questions.reduce((a, q) => a + q.marks, 0);
    need(40);
    pdf.rect(M, y + 4, W - 2 * M, 20, { fill: [241, 245, 249] });
    pdf.text(M + 8, y + 18, s.title, { size: 11, bold: true, color: P });
    pdf.text(W - M - 8, y + 18, `${sm} mark${sm === 1 ? "" : "s"}`, { size: 9.5, color: [71, 85, 105], align: 'right' });
    y += 32;
    for (const q of s.questions) {
      n++;
      const qLines = wrapText(q.question, W - 2 * M - 70, 10.5);
      const optLines = q.type === 'mcq' && !answers ? q.options.map((o, i) => `(${'abcdef'[i]}) ${o}`) : [];
      const ansLines = answers ? wrapText(`Answer: ${q.answer}`, W - 2 * M - 40, 9.5) : [];
      const tf = q.type === 'truefalse' && !answers;
      need(qLines.length * 14 + Math.ceil(optLines.length / 2) * 14 + ansLines.length * 13 + (tf ? 14 : 0) + (q.type === 'long' && !answers ? 70 : q.type === 'short' && !answers ? 36 : 8));
      pdf.text(M, y + 10, `${n}.`, { size: 10.5, bold: true });
      qLines.forEach((l, i) => pdf.text(M + 22, y + 10 + i * 14, l, { size: 10.5 }));
      pdf.text(W - M, y + 10, `[${q.marks}]`, { size: 9.5, color: [100, 116, 139], align: 'right' });
      y += qLines.length * 14 + 2;
      for (let i = 0; i < optLines.length; i += 2) {
        pdf.text(M + 30, y + 10, optLines[i].slice(0, 70), { size: 10 });
        if (optLines[i + 1]) pdf.text(M + 30 + (W - 2 * M - 30) / 2, y + 10, optLines[i + 1].slice(0, 70), { size: 10 });
        y += 14;
      }
      if (tf) { pdf.text(M + 30, y + 10, 'True  /  False', { size: 10, color: [71, 85, 105] }); y += 14; }
      ansLines.forEach((l) => { pdf.text(M + 22, y + 10, l, { size: 9.5, color: [21, 128, 61] }); y += 13; });
      y += answers ? 6 : q.type === 'long' ? 60 : q.type === 'short' ? 28 : 6;
    }
  }
  need(30); pdf.text(W / 2, y + 16, '*** All the best ***', { size: 9.5, color: [148, 163, 184], align: 'center' });
  const buf = pdf.build();
  const safe = `${p.title}${answers ? '-answers' : ''}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'question-paper';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safe}.pdf"`);
  res.end(buf);
});
