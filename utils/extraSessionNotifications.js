import { Parent } from '../models/academic.models.js'
import { ExtraSession, Notification } from '../models/ops.models.js'

const DAY_NAMES = { Mon: 'MONDAY', Tue: 'TUESDAY', Wed: 'WEDNESDAY', Thu: 'THURSDAY', Fri: 'FRIDAY', Sat: 'SATURDAY', Sun: 'SUNDAY' }

export async function createUpcomingExtraSessionReminders(now = new Date()) {
  const target = new Date(now.getTime() + 5 * 60 * 1000)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(target).filter(part => part.type !== 'literal').map(part => [part.type, part.value]))
  const day = DAY_NAMES[parts.weekday]
  if (!day) throw new Error('Could not determine the current school-day for extra-session reminders.')
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`
  const sessions = await ExtraSession.find({ status: 'ACTIVE', daysOfWeek: day, startTime: `${parts.hour}:${parts.minute}` }).lean()
  let created = 0
  for (const session of sessions) {
    const parents = session.studentIds?.length
      ? await Parent.find({ schoolId: session.schoolId, studentIds: { $in: session.studentIds } }).select('userId').lean()
      : []
    const recipients = [...new Set(parents.map(parent => parent.userId).filter(Boolean).map(String))]
    if (!recipients.length) continue
    const reminderKey = `EXTRA_SESSION:${session._id}:${dateKey}`
    const result = await Notification.updateOne(
      { schoolId: session.schoolId, reminderKey },
      { $setOnInsert: {
        schoolId: session.schoolId,
        branchId: session.branchId,
        title: `Extra session reminder: ${session.name}`,
        body: `Your child's ${session.category === 'ACADEMIC' ? 'academic' : 'non-academic'} session starts at ${session.startTime}.`,
        audience: 'TARGETED',
        recipientUserIds: recipients,
        fromDate: now,
        source: 'EXTRA_SESSION_REMINDER',
        reminderKey,
      } },
      { upsert: true },
    )
    if (result.upsertedCount) created++
  }
  return { created, checked: sessions.length }
}
