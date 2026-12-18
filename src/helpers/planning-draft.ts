import type { PlanningEntry } from '../types/index.js'

const clock = (date: Date) => [date.getHours(), date.getMinutes()].map((value) => String(value).padStart(2, '0')).join(':')
const serialDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000

export function planningDraftFields(entry: Pick<PlanningEntry, 'start' | 'end' | 'jobId' | 'userIds' | 'notes'>) {
  const start = new Date(entry.start)
  const end = new Date(entry.end)
  return {
    jobId: entry.jobId, userIds: [...entry.userIds], notes: entry.notes || '',
    startTime: clock(start), endTime: clock(end), endDayOffset: Math.max(0, serialDay(end) - serialDay(start))
  }
}

export function planningDraftInterval(date: string, startTime: string, endTime: string, endDayOffset = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) return
  const start = new Date(`${date}T${startTime}:00`)
  const [year, month, day] = date.split('-').map(Number)
  if (!Number.isFinite(start.getTime()) || start.getFullYear() !== year || start.getMonth() + 1 !== month ||
    start.getDate() !== day || clock(start) !== startTime) return
  const [hour, minute] = endTime.split(':').map(Number)
  const end = new Date(year, month - 1, day + endDayOffset, hour, minute)
  if (!Number.isFinite(end.getTime()) || end <= start || clock(end) !== endTime) return
  return { start: start.toISOString(), end: end.toISOString() }
}
