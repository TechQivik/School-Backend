// AI features for the app: assistant chat, homework helper, translation, daily summary and learning games.
import AiUsage from '../models/AiUsage.js';
import { Homework } from '../models/ops.models.js';
import { ClassRoom } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isFamily } from '../utils/family.js';
import { LANGS, generate, generateJson, translate as translateText } from './provider.js';
import { childContext, indiaToday, pickChild } from './context.js';

const USER_LIMIT = () => Number(process.env.AI_USER_DAILY_LIMIT) || 40;
const SCHOOL_LIMIT = () => Number(process.env.AI_SCHOOL_DAILY_LIMIT) || 400;
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const SAFETY = 'Rules: be kind, simple and age-appropriate. Never give medical, psychological, legal or disciplinary judgements; suggest talking to the class teacher or school office instead. Never invent marks, fees, dates or names. Politely decline anything unsafe or unrelated to school and learning.';
 
/** Daily limits per user and per school. Throws 429 when used up. */
async function checkLimit(req) {
  const { day } = indiaToday();
  const [mine, school] = await Promise.all([
    AiUsage.find({ userId: req.user._id, day }).lean(),
    AiUsage.find({ schoolId: req.user.schoolId, day }).lean(),
  ]);
  const used = mine.reduce((a, r) => a + (r.count || 0), 0);
  if (used >= USER_LIMIT()) throw new HttpError(429, `You have used all ${USER_LIMIT()} AI requests for today. They reset at midnight.`);
  if (school.reduce((a, r) => a + (r.count || 0), 0) >= SCHOOL_LIMIT()) throw new HttpError(429, 'Your school has reached today’s AI limit. Please try again tomorrow.');
  return used;
}
async function record(req, feature) {
  const { day } = indiaToday();
  await AiUsage.updateOne({ userId: req.user._id, day, feature }, { $inc: { count: 1 }, $setOnInsert: { schoolId: req.user.schoolId, role: req.user.role } }, { upsert: true });
}
const withLimit = (feature, fn) => asyncHandler(async (req, res) => {
  const used = await checkLimit(req);
  const data = await fn(req);
  await record(req, feature);
  res.json({ success: true, data: { ...data, usage: { used: used + 1, limit: USER_LIMIT() } } });
});

/** Class / board of the child (families) or of an optional classId (staff) – used to pitch the level. */
async function learnerLevel(req) {
  if (isFamily(req)) {
    const child = await pickChild(req, req.body?.childId);
    const cls = child.classId ? await ClassRoom.findOne({ _id: child.classId, schoolId: req.user.schoolId }).select('name board').lean() : null;
    return { child, level: cls ? `${cls.name}${cls.board ? ' (' + cls.board + ' board)' : ''}` : 'school level' };
  }
  return { child: null, level: clean(req.body?.level, 40) || 'school level' };
}

// POST /school/ai/chat { message, history?: [{role, content}], childId?, language? }
export const chat = withLimit('CHAT', async (req) => {
  const message = clean(req.body?.message, 1000);
  if (!message) throw new HttpError(400, 'Please type a question.');
  let context = null, who = 'a school staff member';
  if (isFamily(req)) {
    const child = await pickChild(req, req.body?.childId);
    context = await childContext(req, child);
    who = req.user.role === 'PARENT' ? `a parent of ${context.student.firstName}` : `${context.student.firstName}, a student`;
  }
  const history = (Array.isArray(req.body?.history) ? req.body.history : []).slice(-6)
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && m.content)
    .map((m) => ({ role: m.role, content: clean(m.content, 800) }));
  const lang = LANGS[req.body?.language] ? ` Reply in ${LANGS[req.body.language]}.` : ' Reply in the same language the user writes in (English or Tamil).';
  const system = [
    `You are Qivi, the friendly assistant in the "Smart School AI" app by TechQivik. You are talking to ${who}.`,
    context ? `Answer questions about the school ONLY from this SCHOOL DATA (JSON). If the answer is not in it, say you don't have that information yet and suggest checking with the school office.\nSCHOOL DATA: ${JSON.stringify(context)}` : 'You have no student data. Help with general school and teaching questions.',
    'You may also explain school subjects simply. Keep answers short (under 150 words), warm, accurate and clear; if unsure, say so instead of guessing; use short bullet points for lists; use ₹ for money.' + lang,
    SAFETY,
  ].join('\n\n');
  const reply = await generate([{ role: 'system', content: system }, ...history, { role: 'user', content: message }]);
  return { reply };
});

// POST /school/ai/homework-help { question, homeworkId?, childId? }
export const homeworkHelp = withLimit('HOMEWORK_HELP', async (req) => {
  const question = clean(req.body?.question, 1200);
  if (!question) throw new HttpError(400, 'Please type what you need help with.');
  const { child, level } = await learnerLevel(req);
  let task = '';
  if (req.body?.homeworkId) {
    const hw = await Homework.findOne({ _id: req.body.homeworkId, schoolId: req.user.schoolId, ...(child?.classId ? { classId: child.classId } : {}) }).lean().catch(() => null);
    if (hw) task = `\nThe homework is: "${clean(hw.title, 150)}". ${clean(hw.description, 400)}`;
  }
  const system = `You are Qivi, a patient tutor for a ${level} student.${task}
Teach, don't just answer: explain the idea in simple steps with a small example, give a hint for the next step, and end with one short question to check understanding. For maths show the method. Never write the whole homework answer for them. Keep it under 180 words. Reply in the language of the question. ${SAFETY}`;
  const reply = await generate([{ role: 'system', content: system }, { role: 'user', content: question }], { maxTokens: 600 });
  return { reply };
});

// POST /school/ai/translate { text, target: 'ta' | 'en' | 'hi' | ... }
export const translate = withLimit('TRANSLATE', async (req) => {
  const text = String(req.body?.text ?? '').trim().slice(0, 2000);
  const target = String(req.body?.target || 'ta');
  if (!text) throw new HttpError(400, 'Nothing to translate.');
  if (!LANGS[target]) throw new HttpError(400, `Choose one of: ${Object.keys(LANGS).join(', ')}.`);
  return { translation: await translateText(text, target), target };
});

// In-memory cache so the daily summary is not regenerated on every Home visit (30 minutes).
const summaryCache = new Map();
// GET /school/ai/daily-summary?childId=&language=
export const dailySummary = asyncHandler(async (req, res) => {
  if (!isFamily(req)) throw new HttpError(403, 'The daily summary is for parents and students.');
  const child = await pickChild(req, req.query.childId);
  const lang = LANGS[req.query.language] ? req.query.language : 'en';
  const key = `${req.user._id}:${child._id}:${indiaToday().day}:${lang}`;
  const hit = summaryCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000 && req.query.refresh !== '1') return res.json({ success: true, data: { summary: hit.summary, cached: true } });
  await checkLimit(req);
  const context = await childContext(req, child);
  const forWho = req.user.role === 'PARENT' ? `${context.student.firstName}'s parent` : context.student.firstName;
  const summary = await generate([
    { role: 'system', content: `You write a short daily school briefing for ${forWho} in the "Smart School AI" app. Use ONLY this SCHOOL DATA: ${JSON.stringify(context)}
Write 3 to 5 short bullet points (start each with an emoji) covering what matters today: classes, homework due soon, attendance today, fees due, notices or events. Skip empty topics. End with one short encouraging line. Under 90 words. ${lang === 'en' ? 'Write in English.' : `Write in ${LANGS[lang]}.`} ${SAFETY}` },
    { role: 'user', content: 'Give me today’s summary.' },
  ], { maxTokens: 300, temperature: 0.5 });
  summaryCache.set(key, { summary, at: Date.now() });
  if (summaryCache.size > 2000) summaryCache.delete(summaryCache.keys().next().value);
  await record(req, 'DAILY_SUMMARY');
  res.json({ success: true, data: { summary, cached: false } });
});

const QUIZ_SCHEMA = {
  type: 'object',
  properties: { questions: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 4 }, answerIndex: { type: 'integer', minimum: 0, maximum: 3 }, explanation: { type: 'string' } }, required: ['question', 'options', 'answerIndex', 'explanation'] } } },
  required: ['questions'],
};
// Cleans the AI's quiz: 4 distinct options, a valid answer, no duplicates. Accepts small format slips (answer as text / "2").
function normalizeQuiz(out, count) {
  const seen = new Set();
  return (Array.isArray(out?.questions) ? out.questions : [])
    .map((q) => {
      const options = (Array.isArray(q?.options) ? q.options : []).map((o) => clean(typeof o === 'string' ? o : o?.text ?? o, 120)).filter(Boolean).slice(0, 4);
      let answerIndex = Number.parseInt(q?.answerIndex, 10);
      if (!(answerIndex >= 0 && answerIndex < 4) && typeof q?.answer === 'string') answerIndex = options.findIndex((o) => o.toLowerCase() === clean(q.answer, 120).toLowerCase());
      return { question: clean(q?.question, 300), options, answerIndex, explanation: clean(q?.explanation, 300) };
    })
    .filter((q) => q.question && q.options.length === 4 && new Set(q.options.map((o) => o.toLowerCase())).size === 4
      && Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex < 4
      && !seen.has(q.question.toLowerCase()) && seen.add(q.question.toLowerCase()))
    .slice(0, count);
}
// POST /school/ai/quiz { subject, topic?, count?, childId? }
export const quiz = withLimit('QUIZ', async (req) => {
  const subject = clean(req.body?.subject, 40) || 'General knowledge';
  const topic = clean(req.body?.topic, 80);
  const count = Math.min(10, Math.max(3, Number(req.body?.count) || 5));
  const { level } = await learnerLevel(req);
  const need = Math.min(count, 3);
  const out = await generateJson([
    { role: 'system', content: `You are an experienced Indian school teacher writing a quiz for ${level} students (CBSE / State board syllabus level).
Rules:
- Every question must be factually correct, clear and have exactly ONE correct answer.
- Exactly 4 short options; the 3 wrong options must be believable but clearly wrong.
- Spread the correct answer across positions A–D (answerIndex 0–3).
- Match the difficulty to ${level}; mix easy and slightly harder questions; no trick questions.
- explanation: one friendly sentence that teaches why the answer is right.
- Use Indian context (₹, Indian names, places, festivals) where it fits. Age-appropriate only.
- For Tamil, write the questions and options in Tamil script.` },
    { role: 'user', content: `Make ${count} different questions on ${subject}${topic ? `, topic: ${topic}` : ''}.` },
  ], QUIZ_SCHEMA, { maxTokens: 2200, temperature: 0.7, check: (o) => normalizeQuiz(o, count).length >= need }).catch((e) => {
    if (e?.statusCode === 502) throw new HttpError(502, `The AI could not prepare a good quiz. Please try again.${e.cause ? ` (${String(e.cause).slice(0, 160)})` : ''}`);
    throw e;
  });
  const questions = normalizeQuiz(out, count);
  if (questions.length < 2) throw new HttpError(502, 'The AI could not prepare a good quiz. Please try again.');
  return { subject, topic, level, questions };
});

const WORDS_SCHEMA = {
  type: 'object',
  properties: { words: { type: 'array', items: { type: 'object', properties: { word: { type: 'string' }, hint: { type: 'string' } }, required: ['word', 'hint'] } } },
  required: ['words'],
};
// POST /school/ai/word-puzzle { topic, count?, childId? }
export const wordPuzzle = withLimit('WORD_PUZZLE', async (req) => {
  const topic = clean(req.body?.topic, 60) || 'Science';
  const count = Math.min(10, Math.max(3, Number(req.body?.count) || 6));
  const { level } = await learnerLevel(req);
  const out = await generateJson([
    { role: 'system', content: `You make vocabulary word puzzles for ${level} students in India. Give common single English words (letters A–Z only, 4 to 10 letters, no spaces, no plurals of each other) about the topic that a ${level} student has learnt. Each clue is one short, simple sentence that does not contain the word or its spelling.` },
    { role: 'user', content: `Give ${count + 2} different words about ${topic}.` },
  ], WORDS_SCHEMA, { maxTokens: 800, check: (o) => (o?.words || []).filter((w) => /^[A-Za-z]{4,10}$/.test(String(w?.word || '').trim())).length >= 3 });
  const seen = new Set();
  const words = (out?.words || [])
    .map((w) => ({ word: String(w?.word || '').trim().toUpperCase(), hint: clean(w?.hint, 140) }))
    .filter((w) => /^[A-Z]{4,10}$/.test(w.word) && w.hint && !w.hint.toUpperCase().includes(w.word) && !seen.has(w.word) && seen.add(w.word))
    .slice(0, count);
  if (words.length < 3) throw new HttpError(502, 'The AI could not prepare the puzzle. Please try again.');
  return { topic, level, words };
});

// GET /school/ai/usage – how many AI requests this user has left today.
export const usage = asyncHandler(async (req, res) => {
  const { day } = indiaToday();
  const rows = await AiUsage.find({ userId: req.user._id, day }).lean();
  res.json({ success: true, data: { used: rows.reduce((a, r) => a + (r.count || 0), 0), limit: USER_LIMIT() } });
});
