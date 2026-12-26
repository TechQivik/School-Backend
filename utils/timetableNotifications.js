import { Notification, Period } from '../models/ops.models.js'

const DAY_NUMBERS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

export async function createUpcomingPeriodReminders(now = new Date()) {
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
  const day = DAY_NUMBERS[parts.weekday]
  if (!day) throw new Error('Could not determine the current school-day for timetable reminders.')
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`
  const periods = await Period.find({ day, startTime: `${parts.hour}:${parts.minute}` })
    .populate('classId', 'name section')
    .populate('subjectId', 'name')
    .populate('teacherId', 'userId name')
    .lean()
  let created = 0
  for (const period of periods) {
    const userId = period.teacherId?.userId
    if (!userId || !period.classId || !period.subjectId) continue
    const className = `${period.classId.name || 'Class'}${period.classId.section ? ` ${period.classId.section}` : ''}`
    const reminderKey = `${period.schoolId}:${dateKey}:${period.classId._id}:${period.period}`
    const result = await Notification.updateOne(
      { schoolId: period.schoolId, reminderKey },
      { $setOnInsert: {
        schoolId: period.schoolId,
        branchId: period.branchId,
        title: `Upcoming class: ${className}`,
        body: `${period.subjectId.name} starts in 5 minutes (Period ${period.period}, ${period.startTime}–${period.endTime}).`,
        audience: 'TARGETED',
        recipientUserIds: [userId],
        fromDate: now,
        source: 'TIMETABLE_REMINDER',
        reminderKey,
      } },
      { upsert: true },
    )
    if (result.upsertedCount) created++
  }
  return { created, checked: periods.length }
}
