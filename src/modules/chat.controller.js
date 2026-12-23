// Parent ↔ teacher chat about one child. Parents can message their child's class teacher and subject teachers;
// teachers can message parents of students in their classes. Every message sends a push notification.
// AI helpers: English grammar check before sending, and translation between English and Indian languages.
import { ChatFile, ChatPost, ChatThread } from '../models/engage.models.js';
import { ClassRoom, Parent, Student, Subject, Teacher } from '../models/academic.models.js';
import User from '../models/User.js';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { loadFamily } from '../utils/family.js';
import { teacherClassIds, teacherLogins, teacherProfile } from '../utils/teacherScope.js';
import { sendToUsers } from '../utils/push.js';
import { LANGS, generateJson, translate as translateText } from '../ai/provider.js';
import { checkLimit, record } from '../ai/ai.controller.js';

const MAX_TEXT = 2000;
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const classLabel = (c) => (c ? `${c.name}${c.section ? ' - ' + c.section : ''}` : '');
const isId = (v) => /^[a-f\d]{24}$/i.test(String(v || ''));
const DEFAULT_CHAT_SETTINGS = { enabled: true, parentTeacherEnabled: true, parentSchoolEnabled: true };

async function schoolChatSettings(schoolId) {
  const school = await School.findById(schoolId).select('chatSettings').lean();
  return { ...DEFAULT_CHAT_SETTINGS, ...(school?.chatSettings || {}) };
}

export const settings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { settings: await schoolChatSettings(req.user.schoolId) } });
});

export const saveSettings = asyncHandler(async (req, res) => {
  const current = await schoolChatSettings(req.user.schoolId);
  const next = { ...current };
  for (const key of Object.keys(DEFAULT_CHAT_SETTINGS)) {
    if (req.body?.[key] === undefined) continue;
    if (typeof req.body[key] !== 'boolean') throw new HttpError(400, `${key} must be true or false.`);
    next[key] = req.body[key];
  }
  const school = await School.findByIdAndUpdate(req.user.schoolId, { $set: { chatSettings: next } }, { new: true, runValidators: true }).select('chatSettings').lean();
  if (!school) throw new HttpError(404, 'School not found.');
  res.json({ success: true, data: { settings: { ...DEFAULT_CHAT_SETTINGS, ...(school.chatSettings || {}) } } });
});

export async function chatAccess(req, _res, next) {
  try {
    const config = await schoolChatSettings(req.user.schoolId);
    if (!config.enabled) throw new HttpError(403, 'Chat is currently disabled by your School Admin.');
    if (req.user.role === 'TEACHER') {
      if (!config.parentTeacherEnabled) throw new HttpError(403, 'Parent–Teacher chat is currently disabled by your School Admin.');
      if ((await teacherProfile(req))?.staffCategory === 'OFFICE_STAFF') throw new HttpError(403, 'Office Staff accounts cannot use Parent–Teacher chat.');
    }
    req.chatSettings = config;
    next();
  } catch (error) { next(error); }
}

/**
 * Who a parent may message, per child: the class teacher, the teachers of the child's subjects, teachers who were given
 * the child's class in User accounts (all with an app login), and the School office (School Admin).
 */
async function parentContacts(req) {
  const schoolId = req.user.schoolId;
  const chatConfig = await schoolChatSettings(schoolId);
  if (!chatConfig.enabled) return [];
  const family = await loadFamily(req);
  if (!family?.students?.length) return [];
  const classes = await ClassRoom.find({ schoolId, _id: { $in: family.classIds } }).select('name section classTeacherId').lean();
  const subjects = await Subject.find({ schoolId, classId: { $in: family.classIds }, teacherId: { $ne: null } }).select('name classId teacherId').lean();
  const assignedTeacherIds = [...new Set([...classes.map((c) => c.classTeacherId), ...subjects.map((s) => s.teacherId)].filter(Boolean).map(String))];
  const teachingProfiles = await Teacher.find({ schoolId, _id: { $in: assignedTeacherIds }, staffCategory: { $ne: 'OFFICE_STAFF' } }).select('_id').lean();
  const teachingIds = new Set(teachingProfiles.map((teacher) => String(teacher._id)));
  const mappedLogins = await teacherLogins(schoolId, [...teachingIds]);
  const activeTeachers = new Set((await User.find({
    schoolId, role: 'TEACHER', isActive: { $ne: false },
    _id: { $in: [...mappedLogins.values()].map((login) => login.userId) },
  }).distinct('_id')).map(String));
  const logins = new Map([...mappedLogins].filter(([, login]) => activeTeachers.has(String(login.userId))));
  const classLogins = await User.find({ schoolId, role: 'TEACHER', isActive: { $ne: false }, classIds: { $in: family.classIds } }).select('name email classIds').lean();
  const classLoginIds = classLogins.map((login) => login._id);
  const classLoginEmails = classLogins.map((login) => login.email).filter(Boolean);
  const officeProfiles = await Teacher.find({ schoolId, staffCategory: 'OFFICE_STAFF', $or: [
    { userId: { $in: classLoginIds } },
    { email: { $in: classLoginEmails.map((email) => new RegExp(`^${String(email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) } },
  ] }).select('userId email').lean();
  const officeIds = new Set(officeProfiles.map((teacher) => teacher.userId && String(teacher.userId)).filter(Boolean));
  const officeEmails = new Set(officeProfiles.map((teacher) => String(teacher.email || '').trim().toLowerCase()).filter(Boolean));
  const admins = await User.find({ schoolId, role: 'SCHOOL_ADMIN', isActive: { $ne: false } }).select('name branchId').lean();
  const out = [];
  for (const child of family.students) {
    const cls = classes.find((c) => String(c._id) === String(child.classId));
    const byUser = new Map(); // login id -> contact
    const add = (userId, name, label, teacherId) => {
      if (!userId) return;
      const k = String(userId);
      const c = byUser.get(k) || { studentId: child._id, studentName: child.name, className: classLabel(cls), teacherUserId: userId, teacherId, name, subjects: [] };
      if (label && !c.subjects.includes(label)) c.subjects.push(label);
      byUser.set(k, c);
    };
    if (chatConfig.parentTeacherEnabled) {
      if (cls?.classTeacherId) { const l = logins.get(String(cls.classTeacherId)); if (l) add(l.userId, l.name, 'Class teacher', l.teacherId); }
      for (const sub of subjects.filter((x) => String(x.classId) === String(child.classId) && teachingIds.has(String(x.teacherId)))) {
        const l = logins.get(String(sub.teacherId));
        if (l) add(l.userId, l.name, sub.name.replace(/\b\w/g, (m) => m.toUpperCase()), l.teacherId);
      }
      for (const u of classLogins.filter((x) => !officeIds.has(String(x._id)) && !officeEmails.has(String(x.email || '').trim().toLowerCase()) && (x.classIds || []).some((id) => String(id) === String(child.classId)))) if (!byUser.has(String(u._id))) add(u._id, u.name, 'Teacher');
    }
    const out1 = [...byUser.values()].map((c) => ({ ...c, subjects: c.subjects.length ? c.subjects : ['Teacher'] }));
    const admin = chatConfig.parentSchoolEnabled ? admins.find((a) => child.branchId && String(a.branchId) === String(child.branchId)) || admins[0] : null;
    if (admin) out1.push({ studentId: child._id, studentName: child.name, className: classLabel(cls), teacherUserId: admin._id, name: 'School office', office: true, subjects: [`School Admin · ${admin.name}`] });
    out.push(...out1);
  }
  return out;
}

/** Parents a teacher may message: parents (with an app login) of active students in the teacher's classes. */
async function teacherContacts(req, onlyStudentId) {
  if (!(await schoolChatSettings(req.user.schoolId)).parentTeacherEnabled) return [];
  const schoolId = req.user.schoolId;
  const ids = await teacherClassIds(req);
  if (ids !== null && !ids.length) return [];
  const q = { schoolId, status: 'ACTIVE', ...(ids === null ? {} : { classId: { $in: ids } }), ...(onlyStudentId ? { _id: onlyStudentId } : {}) };
  const students = await Student.find(q).select('name rollNo classId parentIds').limit(2000).lean();
  const parents = await Parent.find({ schoolId, _id: { $in: students.flatMap((s) => s.parentIds || []) }, userId: { $ne: null } }).select('name phone userId').lean();
  const activeParents = new Set((await User.find({
    schoolId, role: 'PARENT', isActive: { $ne: false },
    _id: { $in: parents.map((parent) => parent.userId) },
  }).distinct('_id')).map(String));
  const classes = await ClassRoom.find({ schoolId, _id: { $in: [...new Set(students.map((s) => String(s.classId)))] } }).select('name section').lean();
  const pById = new Map(parents.map((p) => [String(p._id), p]));
  const out = [];
  for (const s of students) for (const pid of s.parentIds || []) {
    const p = pById.get(String(pid));
    if (p && activeParents.has(String(p.userId))) out.push({ studentId: s._id, studentName: s.name, rollNo: s.rollNo, className: classLabel(classes.find((c) => String(c._id) === String(s.classId))), parentUserId: p.userId, name: p.name });
  }
  return out.sort((a, b) => a.className.localeCompare(b.className) || (Number(a.rollNo) || 999) - (Number(b.rollNo) || 999));
}

// GET /school/chat/contacts
export const contacts = asyncHandler(async (req, res) => {
  const role = req.user.role;
  if (role === 'PARENT') return res.json({ success: true, data: { items: await parentContacts(req) } });
  if (role === 'TEACHER') return res.json({ success: true, data: { items: await teacherContacts(req) } });
  res.json({ success: true, data: { items: [] } });
});

/** The School Admin takes part in "School office" chats (they are on the teacher side of the chat). */
const isOfficeMember = (req, t) => isSchoolAdminRole(req.user) && String(t.teacherUserId) === String(req.user._id);
const teacherSide = (req) => req.user.role === 'TEACHER' || isSchoolAdminRole(req.user);

function mine(req) {
  if (req.user.role === 'PARENT') return { parentUserId: req.user._id };
  if (req.user.role === 'TEACHER') return { teacherUserId: req.user._id };
  if (isSchoolAdminRole(req.user)) return {};
  throw new HttpError(403, 'Chat is for parents and teachers.');
}
const side = (req) => (req.user.role === 'PARENT' ? 'Parent' : 'Teacher');

async function decorate(threads, req) {
  const userIds = [...new Set(threads.flatMap((t) => [t.parentUserId, t.teacherUserId]).map(String))];
  const [users, students] = await Promise.all([
    User.find({ _id: { $in: userIds } }).select('name role').lean(),
    Student.find({ schoolId: req.user.schoolId, _id: { $in: threads.map((t) => t.studentId) } }).select('name classId').lean(),
  ]);
  const classes = await ClassRoom.find({ schoolId: req.user.schoolId, _id: { $in: students.map((s) => s.classId).filter(Boolean) } }).select('name section').lean();
  const u = new Map(users.map((x) => [String(x._id), x])), st = new Map(students.map((x) => [String(x._id), x]));
  return threads.map((t) => {
    const s = st.get(String(t.studentId));
    const other = req.user.role === 'PARENT' ? u.get(String(t.teacherUserId)) : u.get(String(t.parentUserId));
    const office = u.get(String(t.teacherUserId))?.role === 'SCHOOL_ADMIN';
    const member = !isSchoolAdminRole(req.user) || String(t.teacherUserId) === String(req.user._id);
    return {
      _id: t._id, studentId: t.studentId, studentName: s?.name || 'Student', className: classLabel(classes.find((c) => String(c._id) === String(s?.classId))),
      parentUserId: t.parentUserId, teacherUserId: t.teacherUserId, parentName: u.get(String(t.parentUserId))?.name || 'Parent', teacherName: u.get(String(t.teacherUserId))?.name || 'Teacher',
      title: req.user.role === 'PARENT' && office ? 'School office' : isSchoolAdminRole(req.user) && !member ? `${u.get(String(t.parentUserId))?.name || 'Parent'} ↔ ${u.get(String(t.teacherUserId))?.name || 'Teacher'}` : other?.name || '—',
      office,
      lastText: t.lastText || '', lastAt: t.lastAt || t.createdAt, lastMine: String(t.lastSenderId || '') === String(req.user._id),
      unread: req.user.role === 'PARENT' ? t.unreadParent || 0 : member ? t.unreadTeacher || 0 : 0,
      readOnly: !member,
    };
  });
}

// GET /school/chat/threads
export const threads = asyncHandler(async (req, res) => {
  let list = await ChatThread.find({ schoolId: req.user.schoolId, ...mine(req) }).sort({ lastAt: -1, updatedAt: -1 }).limit(300).lean();
  if (req.user.role === 'PARENT') {
    const family = await loadFamily(req);
    const allowed = new Set((family?.studentIds || []).map(String));
    list = list.filter((thread) => allowed.has(String(thread.studentId)));
  } else if (req.user.role === 'TEACHER') {
    const classIds = await teacherClassIds(req);
    if (classIds !== null) {
      const studentIds = await Student.find({ schoolId: req.user.schoolId, status: 'ACTIVE', classId: { $in: classIds } }).distinct('_id');
      const allowed = new Set(studentIds.map(String));
      list = list.filter((thread) => allowed.has(String(thread.studentId)));
    }
  }
  if (isSchoolAdminRole(req.user)) list.sort((a, b) => Number(isOfficeMember(req, b)) - Number(isOfficeMember(req, a)));
  let items = await decorate(list, req);
  if (req.user.role === 'PARENT') {
    const config = req.chatSettings || await schoolChatSettings(req.user.schoolId);
    items = items.filter((thread) => thread.office ? config.parentSchoolEnabled : config.parentTeacherEnabled);
  }
  res.json({ success: true, data: { items } });
});

// GET /school/chat/unread
export const unread = asyncHandler(async (req, res) => {
  if (!['PARENT', 'TEACHER', 'SCHOOL_ADMIN'].includes(req.user.role)) return res.json({ success: true, data: { count: 0 } });
  const key = req.user.role === 'PARENT' ? 'unreadParent' : 'unreadTeacher';
  const who = req.user.role === 'PARENT' ? { parentUserId: req.user._id } : { teacherUserId: req.user._id };
  let list = await ChatThread.find({ schoolId: req.user.schoolId, ...who, [key]: { $gt: 0 } }).select(`${key} teacherUserId studentId`).lean();
  if (req.user.role === 'PARENT') {
    const family = await loadFamily(req);
    const allowed = new Set((family?.studentIds || []).map(String));
    list = list.filter((thread) => allowed.has(String(thread.studentId)));
  } else if (req.user.role === 'TEACHER') {
    const classIds = await teacherClassIds(req);
    if (classIds !== null) {
      const studentIds = await Student.find({ schoolId: req.user.schoolId, status: 'ACTIVE', classId: { $in: classIds } }).distinct('_id');
      const allowed = new Set(studentIds.map(String));
      list = list.filter((thread) => allowed.has(String(thread.studentId)));
    }
  }
  if (req.user.role === 'PARENT') {
    const config = req.chatSettings || await schoolChatSettings(req.user.schoolId);
    if (!config.parentSchoolEnabled || !config.parentTeacherEnabled) {
      const admins = await User.find({ schoolId: req.user.schoolId, role: 'SCHOOL_ADMIN' }).distinct('_id');
      list = list.filter((thread) => admins.some((id) => String(id) === String(thread.teacherUserId)) ? config.parentSchoolEnabled : config.parentTeacherEnabled);
    }
  }
  res.json({ success: true, data: { count: list.reduce((a, t) => a + (t[key] || 0), 0) } });
});

// POST /school/chat/threads { studentId, teacherUserId (parents) | parentUserId (teachers) }  – find or start a chat
export const openThread = asyncHandler(async (req, res) => {
  const { studentId } = req.body || {};
  if (!isId(studentId)) throw new HttpError(400, 'Choose the student.');
  let parentUserId, teacherUserId, teacherId, branchId;
  if (req.user.role === 'PARENT') {
    const c = (await parentContacts(req)).find((x) => String(x.studentId) === String(studentId) && String(x.teacherUserId) === String(req.body.teacherUserId));
    if (!c) throw new HttpError(403, 'You can message your child’s class teacher and subject teachers only.');
    parentUserId = req.user._id; teacherUserId = c.teacherUserId; teacherId = c.teacherId;
  } else if (req.user.role === 'TEACHER') {
    const c = (await teacherContacts(req, studentId)).find((x) => String(x.parentUserId) === String(req.body.parentUserId));
    if (!c) throw new HttpError(403, 'You can message parents of students in your classes only.');
    parentUserId = c.parentUserId; teacherUserId = req.user._id; teacherId = (await teacherProfile(req))?._id;
  } else throw new HttpError(403, 'Parents start School office chats; you can reply to them here.');
  branchId = (await Student.findOne({ _id: studentId, schoolId: req.user.schoolId }).select('branchId').lean())?.branchId || req.user.branchId;
  const key = { schoolId: req.user.schoolId, parentUserId, teacherUserId, studentId };
  let t;
  try {
    t = await ChatThread.findOneAndUpdate(key, { $setOnInsert: { branchId, teacherId, createdBy: req.user._id } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  } catch (e) {
    if (e?.code !== 11000) throw e;
    t = await ChatThread.findOne(key).lean();
  }
  res.json({ success: true, data: { thread: (await decorate([t], req))[0] } });
});

async function loadThread(req) {
  if (!isId(req.params.id)) throw new HttpError(404, 'Chat not found.');
  const t = await ChatThread.findOne({ _id: req.params.id, schoolId: req.user.schoolId, ...mine(req) }).lean();
  if (!t) throw new HttpError(404, 'Chat not found.');
  if (req.user.role === 'PARENT') {
    const family = await loadFamily(req);
    if (!(family?.studentIds || []).some((id) => String(id) === String(t.studentId))) throw new HttpError(403, 'This chat is not for your child.');
  } else if (req.user.role === 'TEACHER') {
    const allowed = await teacherContacts(req, t.studentId);
    if (!allowed.some((contact) => String(contact.parentUserId) === String(t.parentUserId))) throw new HttpError(403, 'This chat is not for a student in your classes.');
  }
  const config = req.chatSettings || await schoolChatSettings(req.user.schoolId);
  if (req.user.role === 'PARENT') {
    const officeUser = await User.exists({ _id: t.teacherUserId, schoolId: req.user.schoolId, role: 'SCHOOL_ADMIN' });
    if (officeUser ? !config.parentSchoolEnabled : !config.parentTeacherEnabled) throw new HttpError(403, 'This chat channel is currently disabled by your School Admin.');
  }
  if (req.user.role === 'TEACHER' && !config.parentTeacherEnabled) throw new HttpError(403, 'Parent–Teacher chat is currently disabled by your School Admin.');
  if (isSchoolAdminRole(req.user) && String(t.teacherUserId) === String(req.user._id) && !config.parentSchoolEnabled) throw new HttpError(403, 'Parent–School Administration chat is currently disabled by your School Admin.');
  return t;
}

// GET /school/chat/threads/:id/messages?after=ISO&before=ISO&limit=
export const messages = asyncHandler(async (req, res) => {
  const t = await loadThread(req);
  const q = { schoolId: req.user.schoolId, threadId: t._id };
  if (req.query.beforeId) {
    if (!isId(req.query.beforeId)) throw new HttpError(400, 'Invalid message cursor.');
    const cursor = await ChatPost.findOne({ _id: req.query.beforeId, schoolId: req.user.schoolId, threadId: t._id }).select('_id createdAt').lean();
    if (!cursor) throw new HttpError(400, 'Invalid message cursor.');
    q.$or = [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }];
  } else if (req.query.afterId) {
    if (!isId(req.query.afterId)) throw new HttpError(400, 'Invalid message cursor.');
    const cursor = await ChatPost.findOne({ _id: req.query.afterId, schoolId: req.user.schoolId, threadId: t._id }).select('_id createdAt').lean();
    if (!cursor) throw new HttpError(400, 'Invalid message cursor.');
    q.$or = [{ createdAt: { $gt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $gt: cursor._id } }];
  } else if (req.query.since) {
    // polling: new messages AND messages that changed (reactions) since the last check
    const since = new Date(req.query.since);
    if (isNaN(since.getTime())) throw new HttpError(400, 'Invalid time.');
    q.updatedAt = { $gt: since };
  } else if (req.query.after) q.createdAt = { $gt: new Date(req.query.after) };
  else if (req.query.before) q.createdAt = { $lt: new Date(req.query.before) };
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const rows = (await ChatPost.find(q).sort({ createdAt: -1, _id: -1 }).limit(limit).lean()).reverse();
  if (req.user.role === 'PARENT' && t.unreadParent) await ChatThread.updateOne({ _id: t._id }, { $set: { unreadParent: 0 } });
  if ((req.user.role === 'TEACHER' || isOfficeMember(req, t)) && t.unreadTeacher) await ChatThread.updateOne({ _id: t._id }, { $set: { unreadTeacher: 0 } });
  // the other side's unread count tells this side which of its own messages are still unread
  const otherUnread = req.user.role === 'PARENT' ? t.unreadTeacher || 0 : t.unreadParent || 0;
  const thread = (await decorate([t], req))[0];
  res.json({ success: true, data: { thread: { ...thread, unread: 0 }, otherUnread, now: new Date(), items: rows.map((m) => postOut(m, req)) } });
});

export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const FILE_TYPES = { 'image/jpeg': 'photo', 'image/png': 'photo', 'image/webp': 'photo', 'application/pdf': 'PDF' };
const MAX_FILE = 3 * 1024 * 1024; // 3 MB
const THUMB_MAX = 40 * 1024;

function postOut(m, req) {
  const me = String(req.user._id);
  const counts = {};
  for (const r of m.reactions || []) counts[r.emoji] = (counts[r.emoji] || 0) + 1;
  return {
    _id: m._id, text: m.text || '', senderUserId: m.senderUserId, senderRole: m.senderRole, mine: String(m.senderUserId) === me, createdAt: m.createdAt,
    replyTo: m.replyTo?.postId ? { postId: m.replyTo.postId, text: m.replyTo.text || '', mine: String(m.replyTo.senderUserId) === me, hasAttachment: !!m.replyTo.hasAttachment } : null,
    reactions: Object.entries(counts).map(([emoji, count]) => ({ emoji, count, mine: (m.reactions || []).some((r) => r.emoji === emoji && String(r.userId) === me) })),
    attachment: m.attachment?.fileId ? { fileId: m.attachment.fileId, name: m.attachment.name, mimeType: m.attachment.mimeType, size: m.attachment.size, thumb: m.attachment.thumb || '' } : null,
  };
}

/** { name, mimeType, data: base64 or data URL, thumb?: small JPEG data URL } → checked file, or null. */
function readAttachment(a) {
  if (!a) return null;
  const mimeType = String(a.mimeType || '');
  if (!FILE_TYPES[mimeType]) throw new HttpError(400, 'You can send photos (JPG, PNG) and PDF files.');
  const raw = String(a.data || '').replace(/^data:[^;]+;base64,/, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new HttpError(400, 'The file could not be read.');
  const bytes = Buffer.from(raw, 'base64');
  if (!bytes.length) throw new HttpError(400, 'The file is empty.');
  if (bytes.length > MAX_FILE) throw new HttpError(400, 'The file is too large (max 3 MB).');
  const magic = bytes.subarray(0, 5).toString('latin1');
  const ok = mimeType === 'application/pdf' ? magic === '%PDF-' : mimeType === 'image/png' ? bytes[0] === 0x89 && magic.slice(1, 4) === 'PNG' : mimeType === 'image/jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8 : magic.startsWith('RIFF');
  if (!ok) throw new HttpError(400, 'The file does not match its type.');
  const thumb = FILE_TYPES[mimeType] === 'photo' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(String(a.thumb || '')) && String(a.thumb).length <= THUMB_MAX * 1.37 ? String(a.thumb) : '';
  const name = String(a.name || (FILE_TYPES[mimeType] === 'PDF' ? 'document.pdf' : 'photo.jpg')).replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120);
  return { name, mimeType, size: bytes.length, data: raw, thumb };
}

// POST /school/chat/threads/:id/messages { text?, replyToId?, attachment?: { name, mimeType, data, thumb? } }
export const send = asyncHandler(async (req, res) => {
  const t = await loadThread(req);
  if (isSchoolAdminRole(req.user) && !isOfficeMember(req, t)) throw new HttpError(403, 'Only the parent and the teacher can send messages in this chat.');
  const text = String(req.body?.text ?? '').replace(/\r/g, '').trim().slice(0, MAX_TEXT);
  const file = readAttachment(req.body?.attachment);
  if (!text && !file) throw new HttpError(400, 'Type a message.');
  let replyTo;
  if (req.body?.replyToId) {
    if (!isId(req.body.replyToId)) throw new HttpError(400, 'The message you are replying to was not found.');
    const orig = await ChatPost.findOne({ _id: req.body.replyToId, schoolId: req.user.schoolId, threadId: t._id }).select('text senderUserId attachment').lean();
    if (!orig) throw new HttpError(400, 'The message you are replying to was not found.');
    replyTo = { postId: orig._id, text: (orig.text || orig.attachment?.name || '').slice(0, 160), senderUserId: orig.senderUserId, hasAttachment: !!orig.attachment?.fileId };
  }
  const base = { schoolId: req.user.schoolId, branchId: t.branchId, createdBy: req.user._id, threadId: t._id };
  const stored = file ? await ChatFile.create({ ...base, name: file.name, mimeType: file.mimeType, size: file.size, data: file.data }) : null;
  const m = await ChatPost.create({ ...base, senderUserId: req.user._id, senderRole: req.user.role, text, ...(replyTo ? { replyTo } : {}),
    ...(stored ? { attachment: { fileId: stored._id, name: file.name, mimeType: file.mimeType, size: file.size, thumb: file.thumb } } : {}) });
  const other = req.user.role === 'PARENT' ? t.teacherUserId : t.parentUserId;
  const preview = text || (file ? `${FILE_TYPES[file.mimeType] === 'PDF' ? '📄' : '📷'} ${FILE_TYPES[file.mimeType] === 'PDF' ? file.name : 'Photo'}` : '');
  await ChatThread.updateOne({ _id: t._id }, { $set: { lastText: preview.slice(0, 200), lastAt: m.createdAt, lastSenderId: req.user._id }, $inc: { [teacherSide(req) ? 'unreadParent' : 'unreadTeacher']: 1 } });
  const student = await Student.findOne({ _id: t.studentId, schoolId: req.user.schoolId }).select('name').lean();
  const title = req.user.role === 'PARENT' ? `${req.user.name || 'Parent'} (${firstName(student?.name)}'s parent)` : isSchoolAdminRole(req.user) ? `School office · about ${firstName(student?.name)}` : `${req.user.name || 'Teacher'} · about ${firstName(student?.name)}`;
  const push = await sendToUsers([other], { title, body: preview.length > 140 ? preview.slice(0, 137) + '…' : preview, data: { source: 'CHAT', url: `/chat/${t._id}`, threadId: t._id } })
    .catch((e) => ({ error: e.message }));
  res.status(201).json({ success: true, data: { message: postOut(typeof m.toObject === 'function' ? m.toObject() : m, req), push: { sent: push?.sent || 0 } } });
});

// PUT /school/chat/threads/:id/messages/:postId/reaction { emoji }  – same emoji again removes it
export const react = asyncHandler(async (req, res) => {
  const t = await loadThread(req);
  if (isSchoolAdminRole(req.user) && !isOfficeMember(req, t)) throw new HttpError(403, 'Only the parent and the teacher can react in this chat.');
  if (!isId(req.params.postId)) throw new HttpError(404, 'Message not found.');
  const emoji = String(req.body?.emoji || '');
  if (emoji && !REACTIONS.includes(emoji)) throw new HttpError(400, 'Choose one of the reactions.');
  const m = await ChatPost.findOne({ _id: req.params.postId, schoolId: req.user.schoolId, threadId: t._id }).lean();
  if (!m) throw new HttpError(404, 'Message not found.');
  const me = String(req.user._id);
  const mineBefore = (m.reactions || []).find((r) => String(r.userId) === me);
  const others = (m.reactions || []).filter((r) => String(r.userId) !== me);
  const reactions = !emoji || mineBefore?.emoji === emoji ? others : [...others, { userId: req.user._id, emoji }];
  const updated = await ChatPost.findOneAndUpdate({ _id: m._id, schoolId: req.user.schoolId }, { $set: { reactions } }, { new: true }).lean();
  res.json({ success: true, data: { message: postOut(updated, req) } });
});

// GET /school/chat/threads/:id/files/:fileId  – the photo / PDF (members of the chat only)
export const file = asyncHandler(async (req, res) => {
  const t = await loadThread(req);
  if (!isId(req.params.fileId)) throw new HttpError(404, 'File not found.');
  const f = await ChatFile.findOne({ _id: req.params.fileId, schoolId: req.user.schoolId, threadId: t._id }).lean();
  if (!f) throw new HttpError(404, 'File not found.');
  const bytes = Buffer.from(f.data, 'base64');
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('Content-Length', String(bytes.length));
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', `${f.mimeType === 'application/pdf' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(f.name)}"`);
  res.end(bytes);
});

const GRAMMAR_SCHEMA = {
  type: 'object',
  properties: {
    isEnglish: { type: 'boolean' }, hasMistakes: { type: 'boolean' }, corrected: { type: 'string' },
    changes: { type: 'array', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, why: { type: 'string' } }, required: ['from', 'to'] } },
  },
  required: ['isEnglish', 'hasMistakes', 'corrected'],
};

// POST /school/chat/assist { text, action: 'grammar' | 'translate', target?: 'ta' | 'en' | 'hi' | 'te' | 'ml' | 'kn' }
export const assist = asyncHandler(async (req, res) => {
  const text = String(req.body?.text ?? '').trim().slice(0, MAX_TEXT);
  if (!text) throw new HttpError(400, 'Type a message first.');
  const action = req.body?.action === 'translate' ? 'translate' : 'grammar';
  await checkLimit(req);
  if (action === 'translate') {
    const target = LANGS[req.body?.target] ? req.body.target : 'en';
    const translation = await translateText(text, target);
    await record(req, 'CHAT_TRANSLATE');
    return res.json({ success: true, data: { translation, target } });
  }
  const out = await generateJson([
    { role: 'system', content: 'You check messages between parents and teachers in an Indian school app. If the text is English, fix grammar, spelling and punctuation, keeping the meaning, names, numbers and the writer\'s polite tone; do not make it longer or more formal than needed. List each change briefly (from, to, a 3–6 word reason). If there are no mistakes, return the text unchanged with hasMistakes false. If the text is NOT English (e.g. Tamil or Hindi), set isEnglish false, hasMistakes false and return it unchanged.' },
    { role: 'user', content: text },
  ], GRAMMAR_SCHEMA, { maxTokens: 900, temperature: 0.1 });
  await record(req, 'CHAT_GRAMMAR');
  const corrected = String(out.corrected || text).trim().slice(0, MAX_TEXT) || text;
  const hasMistakes = !!out.hasMistakes && corrected !== text;
  res.json({ success: true, data: { isEnglish: out.isEnglish !== false, hasMistakes, corrected: hasMistakes ? corrected : text, changes: hasMistakes ? (out.changes || []).slice(0, 10).map((c) => ({ from: String(c.from || '').slice(0, 120), to: String(c.to || '').slice(0, 120), why: String(c.why || '').slice(0, 80) })) : [] } });
});
