// AI features for the app: assistant chat, homework helper, translation, daily summary and learning games.
import AiUsage from '../models/AiUsage.js';
import { Exam, Homework, Mark } from '../models/ops.models.js';
import GameScore from '../models/GameScore.js';
import { weekOf } from '../games/games.controller.js';
import { ClassRoom, Subject } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isFamily } from '../utils/family.js';
import { LANGS, generate, generateJson, translate as translateText } from './provider.js';
import { childContext, indiaToday, pickChild } from './context.js';
import { schoolFacts } from './school-context.js';
import { isSchoolAdminRole } from '../utils/roles.js';

const USER_LIMIT = () => Number(process.env.AI_USER_DAILY_LIMIT) || 40;
const SCHOOL_LIMIT = () => Number(process.env.AI_SCHOOL_DAILY_LIMIT) || 400;
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const SAFETY = 'Rules: be kind, simple and age-appropriate. Never give medical, psychological, legal or disciplinary judgements; suggest talking to the class teacher or school office instead. Never invent marks, fees, dates or names. Politely decline anything unsafe or unrelated to school and learning.';
 
/** Daily limits per user and per school. Throws 429 when used up. */
export async function checkLimit(req) {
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
export async function record(req, feature) {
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
  let context = null, who = 'a school staff member', staffData = null;
  if (!isFamily(req)) {
    staffData = await schoolFacts(req).catch(() => null);
    who = isSchoolAdminRole(req.user) ? 'the School Admin' : 'a teacher';
  }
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
    context ? `Answer questions about the school ONLY from this SCHOOL DATA (JSON). If the answer is not in it, say you don't have that information yet and suggest checking with the school office.\nSCHOOL DATA: ${JSON.stringify(context)}`
      : staffData ? `You help ${who} run the school today. For questions about today's attendance, absentees, fees, leave, exams, exam absentees, low marks, homework, admissions, events, stock or birthdays, answer ONLY from this TODAY DATA (${staffData.facts.scope}); give names and numbers exactly as listed and say clearly when something is not in the data. You may also help with general teaching and school-management questions.\nTODAY DATA: ${JSON.stringify(staffData).slice(0, 12000)}`
      : 'You have no student data. Help with general school and teaching questions.',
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


// ---------------------------------------------------------------- variety: no repeated questions on "Play again"
// Recent questions per user + game are remembered on the server (and the app also sends its own list),
// the AI is told to avoid them, and any repeat that still slips through is dropped.
const recent = new Map();   // `${userId}:${key}` -> [normalised question / word]
const RECENT_MAX = 80;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9஀-௿]+/g, ' ').trim();
const recentKey = (req, key) => `${req.user._id}:${norm(key).slice(0, 60)}`;
function avoidList(req, key) {
  const fromApp = (Array.isArray(req.body?.avoid) ? req.body.avoid : []).slice(-40).map((x) => clean(x, 140)).filter(Boolean);
  const mine = recent.get(recentKey(req, key)) || [];
  return [...new Set([...mine.slice(-40), ...fromApp.map(norm)])].filter(Boolean);
}
function remember(req, key, items) {
  const k = recentKey(req, key);
  const list = [...(recent.get(k) || []), ...items.map(norm)].slice(-RECENT_MAX);
  recent.set(k, list);
  if (recent.size > 5000) recent.delete(recent.keys().next().value);
}
const isRepeat = (text, avoid) => { const n = norm(text); return !n || avoid.some((a) => a === n || (a.length > 25 && (n.includes(a.slice(0, 40)) || a.includes(n.slice(0, 40))))); };
const pick = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);
const SUBTOPICS = {
  maths: ['fractions', 'decimals', 'place value', 'geometry and shapes', 'measurement', 'time and calendar', 'money', 'word problems', 'patterns', 'multiplication and division', 'perimeter and area', 'data and graphs', 'mental maths', 'percentages', 'ratio'],
  science: ['plants', 'animals', 'human body', 'food and health', 'water', 'air and weather', 'light and shadows', 'sound', 'magnets', 'electricity', 'force and motion', 'materials', 'space and planets', 'environment', 'simple machines'],
  english: ['grammar: tenses', 'parts of speech', 'synonyms and antonyms', 'spelling', 'prepositions', 'punctuation', 'idioms', 'one-word substitutes', 'articles', 'singular and plural', 'comprehension of short sentences'],
  'social science': ['Indian states and capitals', 'rivers and mountains of India', 'freedom struggle', 'Indian constitution', 'maps and directions', 'world continents', 'local government', 'ancient India', 'resources', 'festivals and culture'],
  'general knowledge': ['inventions', 'sports', 'famous Indians', 'national symbols', 'world wonders', 'animals and birds', 'space', 'books and authors', 'current awareness for kids', 'flags and countries'],
  computer: ['parts of a computer', 'input and output devices', 'keyboard shortcuts', 'internet safety', 'MS Paint and Word basics', 'storage devices', 'coding basics', 'files and folders'],
  tamil: ['Tamil letters (uyir, mei)', 'Thirukkural', 'Tamil words and meanings', 'opposites in Tamil', 'Tamil proverbs', 'famous Tamil poets'],
};
const THEMES = ['animals', 'food', 'nature', 'school life', 'sports', 'space', 'festivals', 'travel', 'family', 'numbers', 'colours', 'weather', 'jobs', 'history', 'inventions'];
const STYLES = ['short real-life situations', 'fun facts', 'thinking and reasoning', 'story-based', 'compare and choose', 'odd one out', 'fill in the blank'];
/** Fresh "angle" for each round so the questions change even for the same subject. */
function variety(subject, topic) {
  const key = norm(subject);
  const subs = SUBTOPICS[key] || SUBTOPICS[Object.keys(SUBTOPICS).find((k) => key.includes(k)) || ''];
  const focus = topic ? `${topic} (theme for this round: ${pick(THEMES, 1)[0]})` : subs ? `mix of: ${pick(subs, 3).join(', ')}` : `theme: ${pick(THEMES, 2).join(' and ')}`;
  return { focus, style: pick(STYLES, 2).join(' and '), round: Math.floor(Math.random() * 9000) + 1000 };
}
/** Shuffles the options so the right answer moves around. */
function shuffleQuestion(q) {
  const order = pick([0, 1, 2, 3], 4);
  return { ...q, options: order.map((i) => q.options[i]), answerIndex: order.indexOf(q.answerIndex) };
}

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
// POST /school/ai/quiz { subject, topic?, count?, childId?, avoid?: [earlier questions] }
export const quiz = withLimit('QUIZ', async (req) => {
  const subject = clean(req.body?.subject, 40) || 'General knowledge';
  const topic = clean(req.body?.topic, 80);
  const count = Math.min(10, Math.max(3, Number(req.body?.count) || 5));
  const { level } = await learnerLevel(req);
  const key = `quiz:${subject}:${topic}`;
  const avoid = avoidList(req, key);
  const v = variety(subject, topic);
  const need = Math.min(count, 3);
  const fresh = (o) => normalizeQuiz(o, count + 4).filter((q) => !isRepeat(q.question, avoid));
  const out = await generateJson([
    { role: 'system', content: `You are an experienced Indian school teacher writing a quiz for ${level} students (CBSE / State board syllabus level).
Rules:
- Every question must be factually correct, clear and have exactly ONE correct answer.
- Exactly 4 short options; the 3 wrong options must be believable but clearly wrong.
- Spread the correct answer across positions A–D (answerIndex 0–3).
- Match the difficulty to ${level}; mix easy and slightly harder questions; no trick questions.
- explanation: one friendly sentence that teaches why the answer is right.
- Use Indian context (₹, Indian names, places, festivals) where it fits. Age-appropriate only.
- Every question must be NEW and different from each other – different facts, not the same question reworded.
- For Tamil, write the questions and options in Tamil script.` },
    { role: 'user', content: `Quiz round #${v.round}. Make ${count + 2} different questions on ${subject} – ${v.focus}. Style: ${v.style}.${avoid.length ? `\nThe student has ALREADY seen these questions, so do NOT ask them again or reword them:\n- ${avoid.slice(-30).join('\n- ')}` : ''}` },
  ], QUIZ_SCHEMA, { maxTokens: 2600, temperature: 0.9, check: (o) => fresh(o).length >= need }).catch((e) => {
    if (e?.statusCode === 502) throw new HttpError(502, `The AI could not prepare a good quiz. Please try again.${e.cause ? ` (${String(e.cause).slice(0, 160)})` : ''}`);
    throw e;
  });
  const questions = fresh(out).slice(0, count).map(shuffleQuestion);
  if (questions.length < 2) throw new HttpError(502, 'The AI could not prepare a good quiz. Please try again.');
  remember(req, key, questions.map((q) => q.question));
  return { subject, topic, level, questions };
});

const WORDS_SCHEMA = {
  type: 'object',
  properties: { words: { type: 'array', items: { type: 'object', properties: { word: { type: 'string' }, hint: { type: 'string' } }, required: ['word', 'hint'] } } },
  required: ['words'],
};
// POST /school/ai/word-puzzle { topic, count?, childId?, avoid?: [earlier words] }
export const wordPuzzle = withLimit('WORD_PUZZLE', async (req) => {
  const topic = clean(req.body?.topic, 60) || 'Science';
  const count = Math.min(10, Math.max(3, Number(req.body?.count) || 6));
  const { level } = await learnerLevel(req);
  const key = `words:${topic}`;
  const avoid = avoidList(req, key);
  const v = variety(topic, '');
  const valid = (o) => {
    const seen = new Set();
    return (o?.words || [])
      .map((w) => ({ word: String(w?.word || '').trim().toUpperCase(), hint: clean(w?.hint, 140) }))
      .filter((w) => /^[A-Z]{4,10}$/.test(w.word) && w.hint && !w.hint.toUpperCase().includes(w.word) && !avoid.includes(norm(w.word)) && !seen.has(w.word) && seen.add(w.word));
  };
  const out = await generateJson([
    { role: 'system', content: `You make vocabulary word puzzles for ${level} students in India. Give common single English words (letters A–Z only, 4 to 10 letters, no spaces, no plurals of each other) about the topic that a ${level} student has learnt. Each clue is one short, simple sentence that does not contain the word or its spelling.` },
    { role: 'user', content: `Puzzle round #${v.round}. Give ${count + 4} different words about ${topic} (${v.focus}).${avoid.length ? `\nDo NOT use any of these words, the student already had them: ${avoid.slice(-40).join(', ')}` : ''}` },
  ], WORDS_SCHEMA, { maxTokens: 900, temperature: 0.9, check: (o) => valid(o).length >= 3 });
  const words = pick(valid(out), count);
  if (words.length < 3) throw new HttpError(502, 'The AI could not prepare the puzzle. Please try again.');
  remember(req, key, words.map((w) => w.word));
  return { topic, level, words };
});

// GET /school/ai/usage – how many AI requests this user has left today.
export const usage = asyncHandler(async (req, res) => {
  const { day } = indiaToday();
  const rows = await AiUsage.find({ userId: req.user._id, day }).lean();
  res.json({ success: true, data: { used: rows.reduce((a, r) => a + (r.count || 0), 0), limit: USER_LIMIT() } });
});

// ---------------------------------------------------------------- Parent: weekly report
const weeklyCache = new Map();
const safely = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
/** Marks of the child's recently published exams (last 60 days), by subject – first names / subjects only. */
async function recentResults(req, child) {
  if (!req.tenant?.modules?.has?.('EXAMS') || !child.classId) return undefined;
  const since = new Date(Date.now() - 60 * 864e5);
  const exams = await safely(() => Exam.find({ schoolId: req.user.schoolId, classId: child.classId, published: true, $or: [{ startDate: { $gte: since } }, { updatedAt: { $gte: since } }] }).sort({ startDate: -1 }).limit(2).lean(), []);
  const out = [];
  for (const ex of exams) {
    const marks = await safely(() => Mark.find({ schoolId: req.user.schoolId, examId: ex._id, studentId: child._id }).lean(), []);
    if (!marks.length) continue;
    const subj = new Map((await safely(() => Subject.find({ schoolId: req.user.schoolId, _id: { $in: marks.map((m) => m.subjectId) } }).select('name').lean(), [])).map((x) => [String(x._id), x.name]));
    const max = new Map((ex.schedule || []).map((r) => [String(r.subjectId), r.maxMarks]));
    out.push({ exam: ex.name, marks: marks.map((m) => ({ subject: subj.get(String(m.subjectId)) || 'Subject', marks: m.absent ? 'absent' : m.marks, outOf: max.get(String(m.subjectId)) })) });
  }
  return out.length ? out : undefined;
}
// GET /school/ai/weekly-report?childId=&language=en|ta&refresh=1
export const weeklyReport = asyncHandler(async (req, res) => {
  if (!isFamily(req)) throw new HttpError(403, 'The weekly report is for parents and students.');
  const child = await pickChild(req, req.query.childId);
  const lang = LANGS[req.query.language] ? req.query.language : 'en';
  const { day } = indiaToday();
  const key = `${child._id}:${day}:${lang}`;
  const hit = weeklyCache.get(key);
  if (hit && req.query.refresh !== '1') return res.json({ success: true, data: { ...hit, cached: true } });
  await checkLimit(req);
  const context = await childContext(req, child);
  const results = await recentResults(req, child);
  if (results) context.recentResults = results;
  const games = await safely(() => GameScore.findOne({ studentId: child._id, week: weekOf() }).lean(), null);
  if (games) context.learningGamesThisWeek = { points: games.points, gamesPlayed: games.games };
  const name = context.student.firstName;
  const report = await generate([
    { role: 'system', content: `You write a warm, honest WEEKLY progress note about ${name} for ${req.user.role === 'PARENT' ? 'the parent' : name} in the "Smart School AI" app. Use ONLY this SCHOOL DATA: ${JSON.stringify(context)}
Format:
1. One-line headline with an emoji.
2. "✅ Going well" – 2-3 bullets (attendance, homework, marks, games – only what the data shows).
3. "🎯 To work on" – 1-2 gentle bullets (pending homework, absences, low marks, fees due). Skip if nothing.
4. "📅 Coming up" – exams, events, homework due. Skip if nothing.
5. "💡 Tip for home" – one practical 1-sentence activity parents can do this week.
Under 160 words. Never invent numbers. ${lang === 'en' ? 'Write in English.' : `Write in simple ${LANGS[lang]}.`} ${SAFETY}` },
    { role: 'user', content: 'Write this week’s report.' },
  ], { maxTokens: 700, temperature: 0.5 });
  const data = { report, student: name, className: context.student.class, generatedOn: day };
  weeklyCache.set(key, data);
  if (weeklyCache.size > 3000) weeklyCache.delete(weeklyCache.keys().next().value);
  await record(req, 'WEEKLY_REPORT');
  res.json({ success: true, data: { ...data, cached: false } });
});

// ---------------------------------------------------------------- Teacher / admin AI tools
const TOOLS = {
  notice: { label: 'Notice', json: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'] },
    prompt: (i) => `Write a school notice/announcement for ${i.audience || 'parents'} about: ${i.details}. Short clear title (max 8 words) and a polite body (60-120 words) with date/time/what to bring if given. ${i.language === 'both' ? 'Write the body in English, then the same in Tamil.' : i.language === 'ta' ? 'Write in Tamil.' : 'Write in English.'}` },
  homework: { label: 'Homework', json: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' } }, required: ['title', 'description'] },
    prompt: (i) => `Create one homework task for ${i.level || 'the class'}${i.subject ? ` in ${i.subject}` : ''} on: ${i.details}. Title max 8 words. Description: clear numbered steps or 5-8 questions a student can finish in 20-30 minutes, with a fun "bonus" question at the end.` },
  worksheet: { label: 'Worksheet',
    prompt: (i) => `Make a printable worksheet for ${i.level || 'the class'}${i.subject ? ` (${i.subject})` : ''} on: ${i.details}. Section A: 5 multiple-choice questions. Section B: 5 fill in the blanks. Section C: 3 short-answer questions. Then an "Answer key" section. Use simple numbered plain text, no tables.` },
  lesson: { label: 'Lesson plan',
    prompt: (i) => `Write a 40-minute lesson plan for ${i.level || 'the class'}${i.subject ? ` (${i.subject})` : ''} on: ${i.details}. Include: learning objectives, materials, warm-up (5 min), teaching steps with one activity (25 min), quick check questions (5 min), homework idea (5 min). Indian classroom context, practical and low-cost.` },
  remarks: { label: 'Report card remarks', json: { type: 'object', properties: { remarks: { type: 'array', items: { type: 'string' } } }, required: ['remarks'] },
    prompt: (i) => `Write 4 different report-card remarks (each 1-2 sentences, positive first, then one area to improve) for a student. Notes from the teacher: ${i.details}. Do not invent marks. ${i.language === 'ta' ? 'Write in Tamil.' : 'Write in English.'}` },
  message: { label: 'Message to parent',
    prompt: (i) => `Write a short, polite message from the class teacher to a parent about: ${i.details}. Warm and respectful, under 90 words, ending with an offer to talk. ${i.language === 'both' ? 'Give it in English and then in Tamil.' : i.language === 'ta' ? 'Write in Tamil.' : 'Write in English.'}` },
};
// POST /school/ai/teacher-tool { tool, details, subject?, level?, audience?, language? }
export const teacherTool = withLimit('TEACHER_TOOL', async (req) => {
  if (!['SCHOOL_ADMIN', 'TEACHER'].includes(req.user.role)) throw new HttpError(403, 'These tools are for teachers and the school admin.');
  const tool = TOOLS[req.body?.tool];
  if (!tool) throw new HttpError(400, `Choose one of: ${Object.keys(TOOLS).join(', ')}.`);
  const input = { details: clean(req.body?.details, 600), subject: clean(req.body?.subject, 40), level: clean(req.body?.level, 40), audience: clean(req.body?.audience, 40), language: ['en', 'ta', 'both'].includes(req.body?.language) ? req.body.language : 'en' };
  if (input.details.length < 3) throw new HttpError(400, 'Please describe what you need (a few words is enough).');
  const system = `You are Qivi, a helpful assistant for teachers in Indian schools (CBSE / State board). Be accurate, practical and age-appropriate. Never include personal data such as phone numbers. ${SAFETY}`;
  const msgs = [{ role: 'system', content: system }, { role: 'user', content: tool.prompt(input) }];
  if (tool.json) {
    const out = await generateJson(msgs, tool.json, { maxTokens: 1400, temperature: 0.6 });
    if (req.body.tool === 'remarks') {
      const remarks = (out?.remarks || []).map((r) => clean(r, 400)).filter(Boolean).slice(0, 5);
      if (!remarks.length) throw new HttpError(502, 'The AI could not write remarks. Please try again.');
      return { tool: req.body.tool, remarks, text: remarks.map((r, i) => `${i + 1}. ${r}`).join('\n\n') };
    }
    const title = clean(out?.title, 120), body = String(out?.body ?? out?.description ?? '').trim().slice(0, 3000);
    if (!title || !body) throw new HttpError(502, 'The AI could not prepare that. Please try again.');
    return { tool: req.body.tool, title, body, text: `${title}\n\n${body}` };
  }
  const text = await generate(msgs, { maxTokens: 1800, temperature: 0.6 });
  return { tool: req.body.tool, text };
});


// ---------------------------------------------------------------- School Admin / teacher: "Today at school"
const briefCache = new Map();
// GET /school/ai/school-brief?refresh=1&language=en|ta  → AI summary + the lists behind it (lists work even if the AI is down)
export const schoolBrief = asyncHandler(async (req, res) => {
  if (!['SCHOOL_ADMIN', 'TEACHER'].includes(req.user.role)) throw new HttpError(403, 'Today at school is for the School Admin and teachers.');
  const lang = req.query.language === 'ta' ? 'ta' : 'en';
  const key = `${req.user._id}:${lang}`;
  const hit = briefCache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60 * 1000 && req.query.refresh !== '1') return res.json({ success: true, data: { ...hit.data, cached: true } });
  const data = await schoolFacts(req);
  let summary = null, aiError = null;
  try {
    await checkLimit(req);
    summary = await generate([
      { role: 'system', content: `You are Qivi, the school's AI assistant, writing the "Today at school" briefing for ${isSchoolAdminRole(req.user) ? 'the School Admin' : 'a teacher'} (${data.facts.scope}). Use ONLY this DATA: ${JSON.stringify(data).slice(0, 12000)}
Write:
1. One headline line with an emoji (overall picture).
2. 3-6 short bullets of what needs attention today, most urgent first (attendance not marked, absentees, students absent often, pending leave, overdue fees, exam absentees / below-pass marks, homework due, low stock, events, birthdays). Use exact names and numbers from the data; ₹ for money.
3. "👉 Suggested actions:" 2-3 concrete actions (e.g. call parents of students absent 3+ days, send fee reminder, plan re-test for exam absentees).
Skip empty topics. Under 170 words. ${lang === 'ta' ? 'Write in simple Tamil.' : 'Write in English.'} Never invent data.` },
      { role: 'user', content: 'Give me today’s briefing.' },
    ], { maxTokens: 800, temperature: 0.3 });
    await record(req, 'SCHOOL_BRIEF');
  } catch (e) { aiError = e?.message || 'AI summary not available right now.'; }
  const out = { ...data, summary, aiError, generatedAt: new Date().toISOString() };
  if (summary) briefCache.set(key, { at: Date.now(), data: out });
  if (briefCache.size > 2000) briefCache.delete(briefCache.keys().next().value);
  res.json({ success: true, data: { ...out, cached: false } });
});

// ---------------------------------------------------------------- Parent / student helpers
const PARENT_TOOLS = {
  leave: { json: { type: 'object', properties: { reason: { type: 'string' }, letter: { type: 'string' } }, required: ['reason', 'letter'] },
    prompt: (i, c) => `Write a leave request for ${c.student.firstName} (${c.student.class || 'student'}) to the class teacher. Situation: ${i.details}. "reason": one clear sentence for the school's leave form (max 25 words). "letter": a short polite leave letter (60-100 words) signed "Parent of ${c.student.firstName}". ${i.language === 'ta' ? 'Write both in Tamil.' : 'Write both in English.'}` },
  study: { prompt: (i, c) => `Make a simple day-by-day study plan for ${c.student.firstName} (${c.student.class || ''}) using the upcoming exams and timetable in this data: ${JSON.stringify({ upcomingExams: c.upcomingExams, homework: c.homework, timetableToday: c.timetableToday })}. Parent's notes: ${i.details || 'none'}. 30-60 minutes a day, include short breaks, revision of weak topics, one fun activity, sleep on time. If there are no exams in the data, make a 7-day revision plan. Use bullets by day. Under 220 words. ${i.language === 'ta' ? 'Write in Tamil.' : 'Write in English.'}` },
  teacher: { prompt: (i, c) => `Write a short, polite message from a parent to ${c.student.firstName}'s class teacher about: ${i.details}. Respectful, clear, under 80 words, signed "Parent of ${c.student.firstName}". ${i.language === 'ta' ? 'Write in Tamil.' : i.language === 'both' ? 'Give it in English and then in Tamil.' : 'Write in English.'}` },
};
// POST /school/ai/parent-tool { tool: leave|study|teacher, details, childId?, language? }
export const parentTool = withLimit('PARENT_TOOL', async (req) => {
  if (!isFamily(req)) throw new HttpError(403, 'These helpers are for parents and students.');
  const tool = PARENT_TOOLS[req.body?.tool];
  if (!tool) throw new HttpError(400, `Choose one of: ${Object.keys(PARENT_TOOLS).join(', ')}.`);
  const input = { details: clean(req.body?.details, 500), language: ['en', 'ta', 'both'].includes(req.body?.language) ? req.body.language : 'en' };
  if (req.body.tool !== 'study' && input.details.length < 3) throw new HttpError(400, 'Please write a few words about it.');
  const child = await pickChild(req, req.body?.childId);
  const c = await childContext(req, child);
  const msgs = [{ role: 'system', content: `You are Qivi, helping a parent in an Indian school app. Be warm, simple and practical. ${SAFETY}` }, { role: 'user', content: tool.prompt(input, c) }];
  if (tool.json) {
    const out = await generateJson(msgs, tool.json, { maxTokens: 900, temperature: 0.4 });
    const reason = clean(out?.reason, 300), letter = String(out?.letter || '').trim().slice(0, 2000);
    if (!reason || !letter) throw new HttpError(502, 'The AI could not write that. Please try again.');
    return { tool: 'leave', reason, letter, text: letter };
  }
  return { tool: req.body.tool, text: await generate(msgs, { maxTokens: 1000, temperature: 0.5 }) };
});
