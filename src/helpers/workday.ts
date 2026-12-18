import type { Jobs, PlanningEntry } from '../types/index.js'

export function workdayPlan(entries: PlanningEntry[], jobs: Jobs, userId: string, now: number, currentJobId?: string) {
  const upcoming = entries.filter((entry) => {
    const job = jobs[entry.jobId]
    return entry.userIds.includes(userId) && job && !job.archivedAt && job.status !== 'completed' &&
      Number.isFinite(Date.parse(entry.start)) && Date.parse(entry.end) > now
  }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  const focus = currentJobId
    ? upcoming.find((entry) => entry.jobId === currentJobId && Date.parse(entry.start) <= now)
    : upcoming[0]
  return { focus, next: upcoming.find((entry) => entry !== focus && entry.jobId !== currentJobId) }
}
