import type { Job, Jobs } from '../types/index.js'

export const isClosedJob = (job: Pick<Job, 'status' | 'archivedAt'>): boolean =>
  job.status === 'completed' || Boolean(job.archivedAt)

export const planningJobOptions = (jobs: Jobs, originalJobId?: string): [string, Job][] =>
  Object.entries(jobs)
    .filter(([id, job]) => id === originalJobId || !isClosedJob(job))
    .sort(([, a], [, b]) => Number(isClosedJob(a)) - Number(isClosedJob(b)) || a.name.localeCompare(b.name, 'nl'))

export const canScheduleJob = (
  job: Pick<Job, 'status' | 'archivedAt'>,
  end: number,
  keepingOriginalJob: boolean,
  now = Date.now()
): boolean => !isClosedJob(job) || (keepingOriginalJob && end <= now)
