// AI Learning: a short daily lesson about Artificial Intelligence for every student (LKG–12), written by the AI
// for the child's age and language, with a real-life scenario, "explain another way" (10 a day), an AI tutor
// (10 questions a day), a quiz that earns points, and a class view for teachers with AI suggestions and notes.
import { AiClassNote, AiLearnProgress, AiLesson } from '../models/engage.models.js';
import { ClassRoom, Student } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isFamily } from '../utils/family.js';
import { canSeeClass, teacherClassIds } from '../utils/teacherScope.js';
import { LANGS, generate, generateJson } from './provider.js';
import { indiaToday, pickChild } from './context.js';
import { checkLimit, record } from './ai.controller.js';

export const EXPLAIN_LIMIT = 10;
export const ASK_LIMIT = 10;
const POINTS_PER_CORRECT = 10;
const ALL_CORRECT_BONUS = 10;
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const langOf = (v) => (LANGS[v] ? v : 'en');
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

/** Day-by-day topics. Every grade gets the same topic on the same day, explained at its own level. */
export const TOPICS = [
  'What is Artificial Intelligence (AI)?', 'AI around us at home and in school', 'How computers learn from examples', 'Data: the food that AI eats',
  'Finding patterns', 'Voice assistants: how a phone understands us', 'How AI recognises pictures', 'Recommendations: why apps suggest videos and songs',
  'Maps and finding the best route', 'Chatbots: talking with a computer', 'Robots and AI: are they the same?', 'Training and testing an AI',
  'When AI makes mistakes', 'Fairness and bias in AI', 'Staying safe and private with AI', 'AI helping farmers',
  'AI helping doctors and health', 'AI helping us learn', 'Translating languages with AI', 'Self-driving vehicles',
  'Generative AI: making pictures and stories', 'Asking AI good questions (prompts)', 'Checking if an AI answer is true', 'Fake photos, videos and news',
  'AI and jobs of the future', 'Decision trees: yes / no thinking', 'Neural networks: a brain-like idea', 'How a camera AI sees step by step',
  'Sensors: how machines feel the world', 'AI for the environment and climate', 'AI in sports', 'AI in art and music',
  'Rules for using AI responsibly', 'Make your own rule-based helper (no computer needed)', 'Sorting and classifying things', 'Guessing with chances (probability)',
  'AI in Indian languages', 'Careers with AI', 'The future of AI', 'My own AI idea to help my school or town',
];

/** PREKG | LKG | UKG | '1'…'12' from the class name (e.g. "LKG", "5", "Class 11", "XII"). */
export function gradeOf(name) {
  const n = String(name || '').toUpperCase().replace(/STD|STANDARD|CLASS|GRADE|\./g, ' ').trim();
  if (/PRE[\s-]*KG|NURSERY|PLAY/.test(n)) return 'PREKG';
  if (/\bLKG\b|LOWER\s*KG/.test(n)) return 'LKG';
  if (/\bUKG\b|UPPER\s*KG/.test(n)) return 'UKG';
  const roman = { XII: 12, XI: 11, X: 10, IX: 9, VIII: 8, VII: 7, VI: 6, V: 5, IV: 4, III: 3, II: 2, I: 1 };
  const num = n.match(/\b(1[0-2]|[1-9])(ST|ND|RD|TH)?\b/);
  if (num) return num[1];
  const r = n.match(/\b(XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)\b/);
  return r ? String(roman[r[1]]) : '5';
}
const AGE = { PREKG: 3, LKG: 4, UKG: 5 };
export const ageOf = (g) => AGE[g] ?? Number(g) + 5;
export const gradeLabel = (g) => (AGE[g] !== undefined ? g : `Class ${g}`);
const questionCount = (g) => (ageOf(g) <= 5 ? 3 : ageOf(g) <= 10 ? 4 : 5);
const optionCount = (g) => (ageOf(g) <= 5 ? 3 : 4);

function levelGuide(g) {
  const a = ageOf(g);
  if (a <= 5) return `a ${a}-year-old (${gradeLabel(g)}). Use very short sentences (5–8 words), everyday things (toys, mother, food, animals, cartoons), emojis, and a tiny story. No technical words at all. Questions must be answerable by a small child (picture-like, yes/no style choices).`;
  if (a <= 8) return `a ${a}-year-old (${gradeLabel(g)}). Simple sentences, familiar Indian home and school examples, a short story, 1–2 new words explained simply.`;
  if (a <= 11) return `a ${a}-year-old (${gradeLabel(g)}). Clear explanations with relatable Indian examples, simple cause and effect, a small hands-on activity.`;
  if (a <= 14) return `a ${a}-year-old (${gradeLabel(g)}). Explain how it works step by step, introduce correct terms (data, model, training) with meanings, include a thinking question.`;
  return `a ${a}-year-old (${gradeLabel(g)}) preparing for college. Use correct technical terms (datasets, models, training/testing, accuracy, bias, neural networks, generative AI) with precise but readable explanations, real Indian use-cases, ethics and careers.`;
}

const LESSON_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    hook: { type: 'string' },
    explanation: { type: 'array', items: { type: 'string' } },
    scenario: { type: 'object', properties: { title: { type: 'string' }, story: { type: 'string' } }, required: ['title', 'story'] },
    keyPoints: { type: 'array', items: { type: 'string' } },
    tryThis: { type: 'string' },
    funFact: { type: 'string' },
    vocabulary: { type: 'array', items: { type: 'object', properties: { word: { type: 'string' }, meaning: { type: 'string' } }, required: ['word', 'meaning'] } },
    questions: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answerIndex: { type: 'integer' }, explanation: { type: 'string' } }, required: ['question', 'options', 'answerIndex', 'explanation'] } },
    teacherGuide: { type: 'object', properties: { objective: { type: 'string' }, howToTeach: { type: 'array', items: { type: 'string' } }, discussion: { type: 'array', items: { type: 'string' } }, misconceptions: { type: 'array', items: { type: 'string' } } }, required: ['objective', 'howToTeach'] },
  },
  required: ['title', 'hook', 'explanation', 'scenario', 'keyPoints', 'questions', 'teacherGuide'],
};

function validQuestions(qs, g) {
  const n = optionCount(g);
  return (Array.isArray(qs) ? qs : []).map((q) => ({
    question: clean(q?.question, 300),
    options: (Array.isArray(q?.options) ? q.options : []).map((o) => clean(o, 120)).filter(Boolean).slice(0, n),
    answerIndex: Number(q?.answerIndex),
    explanation: clean(q?.explanation, 300),
  })).filter((q) => q.question && q.options.length >= 2 && Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex < q.options.length);
}

/** Topic number for a grade on a day: the next topic after the last day this grade had a lesson. */
async function dayNoFor(schoolId, grade, day) {
  const same = await AiLesson.findOne({ schoolId, grade, day }).select('dayNo').lean();
  if (same) return same.dayNo;
  const earlier = await AiLesson.distinct('day', { schoolId, grade, day: { $lt: day } });
  return earlier.length + 1;
}

/** Today's lesson for a grade and language; asks the AI the first time, then reuses it. */
export async function lessonFor(req, { grade, language, day, branchId, create = true }) {
  const schoolId = req.user.schoolId;
  const found = await AiLesson.findOne({ schoolId, grade, day, language }).lean();
  if (found || !create) return found;
  const dayNo = await dayNoFor(schoolId, grade, day);
  const topic = TOPICS[(dayNo - 1) % TOPICS.length];
  const qn = questionCount(grade), on = optionCount(grade);
  const out = await generateJson([
    { role: 'system', content: `You are an expert, warm teacher who explains Artificial Intelligence to Indian school children. Write today's AI lesson for ${levelGuide(grade)}
Write EVERYTHING in ${LANGS[language]}${language === 'en' ? '' : ' (native script; keep the word "AI" as AI)'}.
Rules:
- title: short and exciting. hook: one line that makes them curious.
- explanation: ${ageOf(grade) <= 5 ? '3 very short' : '3–5 short'} paragraphs, accurate, age-appropriate, no scary content.
- scenario: a practical real-life story from India (home, school, market, farm, bus, hospital) showing this idea in action, with named characters.
- keyPoints: 3–5 short points to remember. tryThis: one activity they can do today without a computer (or with a parent).
- funFact: one true, surprising fact. vocabulary: ${ageOf(grade) <= 5 ? '1–2' : '2–4'} words with simple meanings.
- questions: exactly ${qn} multiple-choice questions ONLY about this lesson, each with exactly ${on} short options, ONE correct answer (answerIndex 0-based, spread across positions), and a one-sentence kind explanation.
- teacherGuide (for the teacher, in ${LANGS[language]}): objective, howToTeach (3–5 steps for a 10-minute class), discussion (2–3 questions to ask the class), misconceptions (1–3 common wrong ideas to correct).
Facts must be correct. Never collect personal data. Be inclusive and kind.` },
    { role: 'user', content: `Day ${dayNo} topic: "${topic}". ${dayNo > 1 ? `Earlier days covered: ${TOPICS.slice(Math.max(0, dayNo - 4), dayNo - 1).join('; ')}. Build on them briefly.` : 'This is their very first AI lesson.'}` },
  ], LESSON_SCHEMA, { maxTokens: 3200, temperature: 0.7, check: (o) => validQuestions(o?.questions, grade).length >= Math.min(2, qn) && Array.isArray(o?.explanation) && o.explanation.length > 0 });
  const content = {
    title: clean(out.title, 120) || topic, hook: clean(out.hook, 240),
    explanation: (out.explanation || []).map((p) => clean(p, 900)).filter(Boolean).slice(0, 6),
    scenario: { title: clean(out.scenario?.title, 120), story: clean(out.scenario?.story, 1500) },
    keyPoints: (out.keyPoints || []).map((p) => clean(p, 240)).filter(Boolean).slice(0, 6),
    tryThis: clean(out.tryThis, 600), funFact: clean(out.funFact, 400),
    vocabulary: (out.vocabulary || []).map((v) => ({ word: clean(v?.word, 60), meaning: clean(v?.meaning, 200) })).filter((v) => v.word).slice(0, 5),
    teacherGuide: {
      objective: clean(out.teacherGuide?.objective, 400),
      howToTeach: (out.teacherGuide?.howToTeach || []).map((p) => clean(p, 300)).filter(Boolean).slice(0, 6),
      discussion: (out.teacherGuide?.discussion || []).map((p) => clean(p, 300)).filter(Boolean).slice(0, 4),
      misconceptions: (out.teacherGuide?.misconceptions || []).map((p) => clean(p, 300)).filter(Boolean).slice(0, 4),
    },
  };
  const doc = { schoolId, branchId: branchId || req.user.branchId, createdBy: req.user._id, day, grade, language, dayNo, topic, content, questions: validQuestions(out.questions, grade).slice(0, qn) };
  try {
    const made = await AiLesson.create(doc);
    return typeof made.toObject === 'function' ? made.toObject() : made;
  } catch (e) {
    if (e?.code === 11000) return AiLesson.findOne({ schoolId, grade, day, language }).lean(); // another student made it a moment ago
    throw e;
  }
}

/** The child (families) and their grade. Staff can't open the student view. */
async function learner(req, childId) {
  if (!isFamily(req)) throw new HttpError(403, 'AI Learning lessons are for students and parents. Teachers can open the class view.');
  const child = await pickChild(req, childId);
  const cls = child.classId ? await ClassRoom.findOne({ _id: child.classId, schoolId: req.user.schoolId }).select('name section').lean() : null;
  return { child, cls, grade: gradeOf(cls?.name) };
}

const publicLesson = (l, revealed) => l && ({
  _id: l._id, day: l.day, dayNo: l.dayNo, topic: l.topic, grade: l.grade, gradeLabel: gradeLabel(l.grade), language: l.language,
  content: { ...l.content, teacherGuide: undefined },
  questions: l.questions.map((q) => (revealed ? q : { question: q.question, options: q.options })),
});
const publicProgress = (p) => p && ({
  day: p.day, explanations: p.explanations || [], chat: p.chat || [], answers: p.answers || [], score: p.score, total: p.total, points: p.points,
  completed: !!p.completedAt, explainLeft: Math.max(0, EXPLAIN_LIMIT - (p.explanations?.length || 0)), askLeft: Math.max(0, ASK_LIMIT - (p.chat?.length || 0)),
});

async function progressFor(req, child, lesson) {
  const schoolId = req.user.schoolId;
  const { day } = indiaToday();
  return AiLearnProgress.findOneAndUpdate(
    { schoolId, studentId: child._id, day },
    { $setOnInsert: { branchId: child.branchId || req.user.branchId, createdBy: req.user._id, classId: child.classId, grade: lesson.grade, dayNo: lesson.dayNo, topic: lesson.topic, openedAt: new Date() }, $set: { language: lesson.language } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
}

// GET /school/ai-learn/today?childId&language
export const today = asyncHandler(async (req, res) => {
  const { child, cls, grade } = await learner(req, req.query.childId);
  const language = langOf(req.query.language);
  const { day } = indiaToday();
  const lesson = await lessonFor(req, { grade, language, day, branchId: child.branchId });
  const progress = await progressFor(req, child, lesson);
  res.json({ success: true, data: {
    child: { _id: child._id, name: child.name, className: cls ? `${cls.name}${cls.section ? ' - ' + cls.section : ''}` : '' },
    lesson: publicLesson(lesson, !!progress.completedAt), progress: publicProgress(progress),
    limits: { explain: EXPLAIN_LIMIT, ask: ASK_LIMIT, pointsPerCorrect: POINTS_PER_CORRECT, allCorrectBonus: ALL_CORRECT_BONUS }, languages: LANGS,
  } });
});

export const STYLES = {
  simple: 'Explain it again in much simpler words, like to a younger child.',
  story: 'Explain it as a short story with characters from an Indian home or school.',
  example: 'Explain it with 3 everyday examples the child already knows.',
  picture: 'Explain it as a "picture in words": a step-by-step visual using emojis and arrows (→), one step per line.',
  game: 'Explain it as a small game or activity the child can play right now.',
  analogy: 'Explain it by comparing it to something familiar (cooking, cricket, a teacher, a library…).',
  steps: 'Explain it in 4–6 numbered steps.',
  qa: 'Explain it as a friendly question-and-answer conversation between a child and a teacher.',
  rhyme: 'Explain it as a short, original rhyme or song (4–8 lines), then one plain sentence.',
  reallife: 'Explain how this is used in real life in India today, with 2–3 examples.',
};

// POST /school/ai-learn/explain { childId, language, style }
export const explain = asyncHandler(async (req, res) => {
  const { child, grade } = await learner(req, req.body?.childId);
  const style = STYLES[req.body?.style] ? req.body.style : 'simple';
  const language = langOf(req.body?.language);
  const { day } = indiaToday();
  const lesson = await lessonFor(req, { grade, language, day, branchId: child.branchId });
  const progress = await progressFor(req, child, lesson);
  if ((progress.explanations?.length || 0) >= EXPLAIN_LIMIT) throw new HttpError(429, `You have used all ${EXPLAIN_LIMIT} extra explanations for today. Ask your teacher, or come back tomorrow!`);
  await checkLimit(req);
  const text = await generate([
    { role: 'system', content: `You are Qivi, a patient AI teacher for ${levelGuide(grade)} Today's lesson is "${lesson.content.title}" (topic: ${lesson.topic}). Lesson summary: ${lesson.content.keyPoints.join(' | ')}.
The student did not fully understand. ${STYLES[style]} Stay strictly on this lesson, be accurate, encouraging and ${ageOf(grade) <= 5 ? 'under 70 words' : 'under 160 words'}. End with one tiny check question. Write in ${LANGS[language]}.` },
    { role: 'user', content: 'Please explain today’s lesson in another way.' },
  ], { maxTokens: 500, temperature: 0.7 });
  await record(req, 'AI_LEARN');
  const updated = await AiLearnProgress.findOneAndUpdate({ _id: progress._id }, { $push: { explanations: { style, text, at: new Date() } } }, { new: true }).lean();
  res.json({ success: true, data: { style, text, progress: publicProgress(updated) } });
});

// POST /school/ai-learn/ask { childId, language, question }
export const ask = asyncHandler(async (req, res) => {
  const question = clean(req.body?.question, 500);
  if (!question) throw new HttpError(400, 'Please type your question.');
  const { child, grade } = await learner(req, req.body?.childId);
  const language = langOf(req.body?.language);
  const { day } = indiaToday();
  const lesson = await lessonFor(req, { grade, language, day, branchId: child.branchId });
  const progress = await progressFor(req, child, lesson);
  if ((progress.chat?.length || 0) >= ASK_LIMIT) throw new HttpError(429, `You have asked all ${ASK_LIMIT} questions for today. Great curiosity! Come back tomorrow.`);
  await checkLimit(req);
  const history = (progress.chat || []).slice(-4).flatMap((c) => [{ role: 'user', content: c.q }, { role: 'assistant', content: c.a }]);
  const a = await generate([
    { role: 'system', content: `You are Qivi, a friendly AI tutor for ${levelGuide(grade)} Today's AI lesson is "${lesson.content.title}" (${lesson.topic}). Answer questions about Artificial Intelligence, technology and today's lesson. Be accurate, simple, kind; ${ageOf(grade) <= 5 ? 'under 50 words' : 'under 140 words'}; give a small example. If the question is not about AI, technology or learning, gently bring them back to today's lesson. Never ask for personal details. Reply in ${LANGS[language]}.` },
    ...history, { role: 'user', content: question },
  ], { maxTokens: 450, temperature: 0.5 });
  await record(req, 'AI_LEARN');
  const updated = await AiLearnProgress.findOneAndUpdate({ _id: progress._id }, { $push: { chat: { q: question, a, at: new Date(), by: req.user.role } } }, { new: true }).lean();
  res.json({ success: true, data: { answer: a, progress: publicProgress(updated) } });
});

// POST /school/ai-learn/answers { childId, language, answers: [choiceIndex …] }  – once a day
export const submitAnswers = asyncHandler(async (req, res) => {
  const { child, grade } = await learner(req, req.body?.childId);
  const language = langOf(req.body?.language);
  const { day } = indiaToday();
  const lesson = await lessonFor(req, { grade, language, day, branchId: child.branchId });
  const progress = await progressFor(req, child, lesson);
  if (progress.completedAt) throw new HttpError(409, 'Today’s questions are already answered. New questions come tomorrow!');
  const choices = Array.isArray(req.body?.answers) ? req.body.answers : [];
  if (choices.length !== lesson.questions.length || choices.some((c) => !Number.isInteger(Number(c)))) throw new HttpError(400, 'Please answer every question.');
  const answers = lesson.questions.map((q, i) => ({ index: i, choice: Number(choices[i]), correct: Number(choices[i]) === q.answerIndex }));
  const score = answers.filter((a) => a.correct).length, total = answers.length;
  const points = score * POINTS_PER_CORRECT + (score === total ? ALL_CORRECT_BONUS : 0);
  const updated = await AiLearnProgress.findOneAndUpdate({ _id: progress._id, completedAt: null }, { $set: { answers, score, total, points, completedAt: new Date() } }, { new: true }).lean();
  if (!updated) throw new HttpError(409, 'Today’s questions are already answered.');
  const praise = score === total ? 'Superstar! Every answer is correct 🌟' : score >= Math.ceil(total / 2) ? 'Well done! You learned a lot today 👏' : 'Good try! Read the explanations and try the "Explain another way" button 💡';
  res.json({ success: true, message: praise, data: { score, total, points, answers, lesson: publicLesson(lesson, true), progress: publicProgress(updated) } });
});

// GET /school/ai-learn/summary?childId  – points, streak, last 14 days, rank in class
export const summary = asyncHandler(async (req, res) => {
  const { child } = await learner(req, req.query.childId);
  const schoolId = req.user.schoolId;
  const rows = await AiLearnProgress.find({ schoolId, studentId: child._id }).sort({ day: -1 }).limit(120).lean();
  const done = rows.filter((r) => r.completedAt);
  const totalPoints = done.reduce((a, r) => a + (r.points || 0), 0);
  let streak = 0;
  const { start } = indiaToday();
  const dayStr = (t) => new Date(t).toISOString().slice(0, 10);
  const doneDays = new Set(done.map((r) => r.day));
  for (let i = doneDays.has(dayStr(start.getTime() + 5.5 * 36e5)) ? 0 : 1; i < 400; i++) {
    const d = dayStr(start.getTime() + 5.5 * 36e5 - i * 864e5);
    if (doneDays.has(d)) streak++; else break;
  }
  let rank = null, classSize = null;
  if (child.classId) {
    const all = await AiLearnProgress.find({ schoolId, classId: child.classId, completedAt: { $ne: null } }).select('studentId points').lean();
    const by = new Map();
    for (const r of all) by.set(String(r.studentId), (by.get(String(r.studentId)) || 0) + (r.points || 0));
    const sorted = [...by.values()].sort((a, b) => b - a);
    classSize = by.size || null;
    rank = totalPoints ? sorted.indexOf(totalPoints) + 1 : null;
  }
  const badges = [
    done.length >= 1 && { key: 'first', label: 'First lesson', icon: '🚀' }, streak >= 3 && { key: 'streak3', label: '3-day streak', icon: '🔥' },
    streak >= 7 && { key: 'streak7', label: '7-day streak', icon: '🏆' }, done.some((r) => r.total && r.score === r.total) && { key: 'perfect', label: 'Perfect score', icon: '🌟' },
    done.length >= 10 && { key: 'ten', label: '10 lessons', icon: '🎓' }, totalPoints >= 500 && { key: 'p500', label: '500 points', icon: '💎' },
  ].filter(Boolean);
  res.json({ success: true, data: {
    totalPoints, streak, lessonsDone: done.length, rank, classSize, badges,
    history: rows.slice(0, 14).map((r) => ({ day: r.day, dayNo: r.dayNo, topic: r.topic, score: r.score, total: r.total, points: r.points, completed: !!r.completedAt })),
  } });
});

// ---------- Teachers / School Admin ----------

async function classFor(req, classId) {
  if (!/^[a-f\d]{24}$/i.test(String(classId || ''))) throw new HttpError(400, 'Choose a class.');
  const cls = await ClassRoom.findOne({ _id: classId, schoolId: req.user.schoolId }).select('name section branchId').lean();
  if (!cls) throw new HttpError(404, 'Class not found.');
  if (!(await canSeeClass(req, classId))) throw new HttpError(403, 'You can open AI Learning only for your assigned classes.');
  return cls;
}

// GET /school/ai-learn/classes  – classes this login can open
export const myClasses = asyncHandler(async (req, res) => {
  const ids = await teacherClassIds(req);
  const q = { schoolId: req.user.schoolId, ...(ids === null ? {} : { _id: { $in: ids } }) };
  const items = (await ClassRoom.find(q).select('name section').lean()).map((c) => ({ _id: c._id, name: c.name, section: c.section, grade: gradeOf(c.name), label: `${c.name}${c.section ? ' - ' + c.section : ''}` }));
  res.json({ success: true, data: { items } });
});

/** Everything the teacher sees for one class and day. */
async function classReport(req, cls, day, language) {
  const schoolId = req.user.schoolId;
  const grade = gradeOf(cls.name);
  const { day: todayDay } = indiaToday();
  const lesson = await lessonFor(req, { grade, language, day, branchId: cls.branchId, create: day === todayDay })
    || await AiLesson.findOne({ schoolId, grade, day }).lean(); // other language already made that day
  const [students, progress, note] = await Promise.all([
    Student.find({ schoolId, classId: cls._id, status: 'ACTIVE' }).select('name rollNo admissionNo').lean(),
    AiLearnProgress.find({ schoolId, classId: cls._id, day }).lean(),
    AiClassNote.findOne({ schoolId, classId: cls._id, day }).lean(),
  ]);
  const byStudent = new Map(progress.map((p) => [String(p.studentId), p]));
  const rows = students.map((s) => {
    const p = byStudent.get(String(s._id));
    return {
      studentId: s._id, name: s.name, rollNo: s.rollNo, admissionNo: s.admissionNo,
      status: !p ? 'NOT_STARTED' : p.completedAt ? 'DONE' : 'LEARNING',
      score: p?.score ?? null, total: p?.total ?? null, points: p?.points ?? 0,
      explainCount: p?.explanations?.length || 0, askCount: p?.chat?.length || 0,
      answers: p?.answers || [], questionsAsked: (p?.chat || []).map((c) => c.q), language: p?.language,
    };
  }).sort((a, b) => (Number(a.rollNo) || 999) - (Number(b.rollNo) || 999) || String(a.name).localeCompare(String(b.name)));
  const done = rows.filter((r) => r.status === 'DONE');
  const perQuestion = (lesson?.questions || []).map((q, i) => {
    const got = done.map((r) => r.answers.find((a) => a.index === i)).filter(Boolean);
    const wrong = got.filter((a) => !a.correct);
    const counts = {};
    for (const a of wrong) counts[a.choice] = (counts[a.choice] || 0) + 1;
    const common = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return { index: i, question: q.question, options: q.options, answerIndex: q.answerIndex, answered: got.length,
      correctPct: got.length ? Math.round(((got.length - wrong.length) / got.length) * 100) : null, commonWrong: common ? { choice: Number(common[0]), count: common[1] } : null };
  });
  return {
    class: { _id: cls._id, label: `${cls.name}${cls.section ? ' - ' + cls.section : ''}`, grade, gradeLabel: gradeLabel(grade) },
    day, lesson: lesson ? { ...publicLesson(lesson, true), content: lesson.content } : null,
    students: rows,
    stats: {
      students: rows.length, started: rows.filter((r) => r.status !== 'NOT_STARTED').length, done: done.length,
      averagePct: done.length ? Math.round(done.reduce((a, r) => a + (r.total ? r.score / r.total : 0), 0) / done.length * 100) : null,
      perfect: done.filter((r) => r.total && r.score === r.total).length, explainUsed: rows.reduce((a, r) => a + r.explainCount, 0), questionsAsked: rows.reduce((a, r) => a + r.askCount, 0),
    },
    perQuestion, note: note?.note || '', suggestions: note?.suggestions || null, suggestedAt: note?.suggestedAt || null,
  };
}

// GET /school/ai-learn/class?classId&day&language
export const classView = asyncHandler(async (req, res) => {
  const cls = await classFor(req, req.query.classId);
  const day = isDay(req.query.day) ? req.query.day : indiaToday().day;
  res.json({ success: true, data: await classReport(req, cls, day, langOf(req.query.language)) });
});

const SUGGEST_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    strengths: { type: 'array', items: { type: 'string' } },
    gaps: { type: 'array', items: { type: 'string' } },
    actions: { type: 'array', items: { type: 'string' } },
    studentsToHelp: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, reason: { type: 'string' }, tip: { type: 'string' } }, required: ['name', 'reason'] } },
    nextLessonTip: { type: 'string' },
  },
  required: ['summary', 'actions'],
};

// POST /school/ai-learn/class/suggest { classId, day, language }
export const suggest = asyncHandler(async (req, res) => {
  const cls = await classFor(req, req.body?.classId);
  const day = isDay(req.body?.day) ? req.body.day : indiaToday().day;
  const language = langOf(req.body?.language);
  const r = await classReport(req, cls, day, language);
  if (!r.lesson) throw new HttpError(409, 'There is no AI lesson for this class on that day.');
  if (!r.stats.started) throw new HttpError(409, 'No student has opened today’s lesson yet. Try again after students answer.');
  await checkLimit(req);
  const firstName = (n) => String(n || '').split(/\s+/)[0];
  const data = {
    lesson: r.lesson.content.title, topic: r.lesson.topic, grade: r.class.gradeLabel, stats: r.stats,
    questions: r.perQuestion.map((q) => ({ question: q.question, correctAnswer: q.options[q.answerIndex], correctPct: q.correctPct, commonWrongAnswer: q.commonWrong ? q.options[q.commonWrong.choice] : null })),
    students: r.students.filter((s) => s.status !== 'NOT_STARTED').map((s) => ({ name: firstName(s.name), score: s.score, total: s.total, explanationsUsed: s.explainCount, asked: s.questionsAsked.slice(0, 3) })),
    notStarted: r.students.filter((s) => s.status === 'NOT_STARTED').length,
  };
  const out = await generateJson([
    { role: 'system', content: `You are an experienced teacher-coach. Look at how a ${r.class.gradeLabel} class did in today's AI lesson and advise the class teacher. Be specific, practical and kind; never judge a child harshly. summary: 2–3 sentences. strengths: what most students understood. gaps: what they misunderstood (use the common wrong answers and their questions). actions: 3–5 concrete things to do in the next class (5–10 minutes each). studentsToHelp: up to 5 students (first names from the data only) who need help, with reason and a tip. nextLessonTip: one line. Write in ${LANGS[language]}.` },
    { role: 'user', content: JSON.stringify(data).slice(0, 12000) },
  ], SUGGEST_SCHEMA, { maxTokens: 1400, temperature: 0.4 });
  await record(req, 'AI_LEARN_TEACHER');
  const suggestions = {
    summary: clean(out.summary, 800), strengths: (out.strengths || []).map((x) => clean(x, 300)).slice(0, 5), gaps: (out.gaps || []).map((x) => clean(x, 300)).slice(0, 5),
    actions: (out.actions || []).map((x) => clean(x, 300)).slice(0, 6), studentsToHelp: (out.studentsToHelp || []).map((s) => ({ name: clean(s.name, 60), reason: clean(s.reason, 200), tip: clean(s.tip, 200) })).slice(0, 5),
    nextLessonTip: clean(out.nextLessonTip, 300), language,
  };
  await AiClassNote.updateOne({ schoolId: req.user.schoolId, classId: cls._id, day },
    { $set: { suggestions, suggestedAt: new Date(), updatedBy: req.user._id }, $setOnInsert: { branchId: cls.branchId || req.user.branchId, createdBy: req.user._id } }, { upsert: true });
  res.json({ success: true, data: { suggestions, suggestedAt: new Date() } });
});

// PUT /school/ai-learn/class/note { classId, day, note }
export const saveNote = asyncHandler(async (req, res) => {
  const cls = await classFor(req, req.body?.classId);
  const day = isDay(req.body?.day) ? req.body.day : indiaToday().day;
  const note = String(req.body?.note ?? '').trim().slice(0, 4000);
  await AiClassNote.updateOne({ schoolId: req.user.schoolId, classId: cls._id, day },
    { $set: { note, updatedBy: req.user._id }, $setOnInsert: { branchId: cls.branchId || req.user.branchId, createdBy: req.user._id } }, { upsert: true });
  res.json({ success: true, message: 'Notes saved.', data: { note } });
});

// POST /school/ai-learn/teacher-ask { classId, language, question }  – teacher's own AI questions (10 a day)
export const teacherAsk = asyncHandler(async (req, res) => {
  const cls = await classFor(req, req.body?.classId);
  const question = clean(req.body?.question, 600);
  if (!question) throw new HttpError(400, 'Please type your question.');
  const language = langOf(req.body?.language);
  const { day } = indiaToday();
  const grade = gradeOf(cls.name);
  const used = await AiClassNote.findOne({ schoolId: req.user.schoolId, classId: cls._id, day }).select('teacherAsks').lean();
  const mine = (used?.teacherAsks || []).filter((x) => String(x.userId) === String(req.user._id));
  if (mine.length >= ASK_LIMIT) throw new HttpError(429, `You have used all ${ASK_LIMIT} AI questions for this class today.`);
  await checkLimit(req);
  const lesson = await AiLesson.findOne({ schoolId: req.user.schoolId, grade, day }).lean();
  const a = await generate([
    { role: 'system', content: `You help a teacher of ${gradeLabel(grade)} (age about ${ageOf(grade)}) teach Artificial Intelligence. ${lesson ? `Today's lesson: "${lesson.content.title}" (${lesson.topic}).` : ''} Give accurate, practical classroom help: explanations, analogies, activities, answers to student doubts. Under 200 words. Reply in ${LANGS[language]}.` },
    { role: 'user', content: question },
  ], { maxTokens: 600, temperature: 0.5 });
  await record(req, 'AI_LEARN_TEACHER');
  await AiClassNote.updateOne({ schoolId: req.user.schoolId, classId: cls._id, day },
    { $push: { teacherAsks: { userId: req.user._id, q: question, a, at: new Date() } }, $setOnInsert: { branchId: cls.branchId || req.user.branchId, createdBy: req.user._id } }, { upsert: true });
  res.json({ success: true, data: { answer: a, left: ASK_LIMIT - mine.length - 1 } });
});
