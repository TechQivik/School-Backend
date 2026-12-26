// Play & Learn: weekly class leaderboard. Families send the points of a finished game; everyone in
// the class sees the top players by first name only (no ids, no other personal data).
import mongoose from 'mongoose';
import GameScore from '../models/GameScore.js';
import { ClassRoom } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isFamily } from '../utils/family.js';
import { indiaToday, pickChild } from '../ai/context.js';

const MAX_PER_GAME = 200;    // highest score one game can give (2× daily challenge = 100)
const MAX_PER_DAY = 1000;    // stops endless farming
const GAMES = new Set(['quiz', 'riddles', 'vocab', 'gk', 'science', 'daily', 'words', 'hangman', 'math', 'tables', 'memory', 'patterns']);

/** Monday of the current week (India time) as YYYY-MM-DD. */
export function weekOf(now = new Date()) {
  const { start, weekday } = indiaToday(now);
  return indiaToday(new Date(start.getTime() - (weekday - 1) * 864e5 + 6 * 3600e3)).day;
}
export const displayName = (name) => {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  return p.length ? `${p[0]}${p.length > 1 ? ' ' + p[p.length - 1][0].toUpperCase() + '.' : ''}` : 'Student';
};

// POST /school/games/score { game, points, childId? }
export const saveScore = asyncHandler(async (req, res) => {
  if (!isFamily(req)) return res.json({ success: true, data: { saved: false } }); // staff play for fun, not ranked
  const game = String(req.body?.game || '');
  const points = Math.round(Number(req.body?.points));
  if (!GAMES.has(game)) throw new HttpError(400, 'Unknown game.');
  if (!Number.isFinite(points) || points < 0 || points > MAX_PER_GAME) throw new HttpError(400, 'Invalid score.');
  const child = await pickChild(req, req.body?.childId);
  const week = weekOf(), { day } = indiaToday();
  const row = await GameScore.findOne({ studentId: child._id, week }).lean();
  const usedToday = row?.day === day ? row.dayPoints || 0 : 0;
  const add = Math.max(0, Math.min(points, MAX_PER_DAY - usedToday));
  await GameScore.updateOne(
    { studentId: child._id, week },
    { $set: { schoolId: req.user.schoolId, classId: child.classId, name: displayName(child.name), day, dayPoints: usedToday + add }, $inc: { points: add, games: 1 } },
    { upsert: true },
  );
  res.json({ success: true, data: { saved: true, added: add, capped: add < points } });
});

// GET /school/games/leaderboard?childId=  (families)   |   ?classId=  (teachers / admin)
export const leaderboard = asyncHandler(async (req, res) => {
  let classId, me = null;
  if (isFamily(req)) {
    const child = await pickChild(req, req.query.childId);
    classId = child.classId; me = String(child._id);
  } else {
    classId = req.query.classId;
    if (!classId || !mongoose.isValidObjectId(classId)) {
      const first = await ClassRoom.findOne({ schoolId: req.user.schoolId }).sort({ name: 1 }).select('_id').lean();
      classId = first?._id;
    }
  }
  if (!classId) return res.json({ success: true, data: { week: weekOf(), top: [], me: null, players: 0 } });
  const cls = await ClassRoom.findOne({ _id: classId, schoolId: req.user.schoolId }).select('name section').lean();
  if (!cls) throw new HttpError(404, 'Class not found.');
  const week = weekOf();
  const rows = await GameScore.find({ schoolId: req.user.schoolId, classId: cls._id, week, points: { $gt: 0 } }).sort({ points: -1, updatedAt: 1 }).lean();
  const ranked = rows.map((r, i) => ({ rank: i + 1, name: r.name, points: r.points, games: r.games, me: me !== null && String(r.studentId) === me }));
  const mine = ranked.find((r) => r.me) || null;
  res.json({ success: true, data: { className: `${cls.name}${cls.section ? ' ' + cls.section : ''}`, classId: cls._id, week, top: ranked.slice(0, 10), me: mine, players: ranked.length } });
});
