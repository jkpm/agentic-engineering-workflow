import type { Activity, Job, Run, Status } from '../types'

export const STAGES = [
  { id: 'plan', name: 'Plan' },
  { id: 'checks', name: 'Checks' },
  { id: 'build', name: 'Build' },
  { id: 'gate', name: 'Gate' },
  { id: 'review', name: 'Review' },
  { id: 'fix', name: 'Fix' },
  { id: 'accept', name: 'Accept' },
] as const

const STATUSES: readonly string[] = [
  'pending',
  'running',
  'waiting',
  'passed',
  'failed',
  'skipped',
]
const KEPT_ACTIVITY = 60
const KEPT_TEXT = 12000

export type JobInput = {
  stage: string
  name: string
  status: string
  detail?: string
}

export const isDone = (status: Status): boolean =>
  ['passed', 'failed', 'skipped', 'canceled'].includes(status)

export const clip = (text: string, max: number): string =>
  text.length > max ? `${Array.from(text).slice(0, max).join('')}…` : text

/** The last attempt of each job name in a stage; earlier ones were retried. */
export const latest = (jobs: Job[]): Job[] =>
  jobs.filter(
    (job, at) =>
      !jobs.slice(at + 1).some(o => o.stage === job.stage && o.name === job.name),
  )

export const stageStatus = (run: Run, stage: string): Status => {
  const all = latest(run.jobs).filter(job => job.stage === stage)
  const has = (status: Status) => all.some(job => job.status === status)
  if (all.length === 0) return 'pending'
  if (has('waiting')) return 'waiting'
  if (has('running')) return 'running'
  if (has('failed')) return 'failed'
  if (has('canceled')) return 'canceled'
  if (has('pending')) return has('passed') ? 'running' : 'pending'

  return has('passed') ? 'passed' : 'skipped'
}

export const runStatus = (run: Run): Status => {
  const all = STAGES.map(stage => stageStatus(run, stage.id))
  if (all.includes('waiting')) return 'waiting'
  if (all.includes('running')) return 'running'
  const last = all[all.length - 1]
  if (last !== undefined && isDone(last)) return last
  if (all.includes('failed')) return 'failed'

  return all.some(isDone) ? 'running' : 'pending'
}

/** The stage an agent belongs to: its role's own, else the one under way. */
export const stageFor = (run: Run, type: string, parentId?: string): string => {
  const parent = run.jobs.find(job => job.agentId && job.agentId === parentId)
  if (parent) return parent.stage
  if (type.endsWith(':reviewer')) return 'review'
  if (type.endsWith(':rescuer')) return 'fix'
  const current = STAGES.filter(stage =>
    run.jobs.some(
      job => job.stage === stage.id && !job.agentId && job.status === 'running',
    ),
  ).pop()

  return current?.id ?? (type.endsWith(':scout') ? 'plan' : 'build')
}

const settle = (job: Job, status: Status, now: number): Job => ({
  ...job,
  status,
  startedAt: job.startedAt ?? (status === 'pending' ? undefined : now),
  endedAt: isDone(status) ? (job.endedAt ?? now) : undefined,
})

/** Adds or moves the jobs the orchestrator reports; returns what it refused. */
export const applyJobs = (
  run: Run,
  inputs: JobInput[],
  now: number,
): { run: Run; refused: string[] } => {
  const refused: string[] = []
  let jobs = run.jobs
  for (const input of inputs) {
    const isKnown =
      STAGES.some(stage => stage.id === input.stage) &&
      STATUSES.includes(input.status) &&
      typeof input.name === 'string' &&
      input.name.trim() !== ''
    if (!isKnown) {
      refused.push(`${input.stage}/${input.name}: ${input.status}`)
      continue
    }
    const status = input.status as Status
    const found = [...jobs]
      .reverse()
      .find(job => job.stage === input.stage && job.name === input.name)
    const isRetry =
      found !== undefined &&
      !found.agentId &&
      isDone(found.status) &&
      !isDone(status)
    if (found && !isRetry) {
      jobs = jobs.map(job =>
        job.id === found.id
          ? { ...settle(job, status, now), detail: input.detail ?? job.detail }
          : job,
      )
      continue
    }
    const attempt = (found?.attempt ?? 0) + 1
    const fresh: Job = {
      id: `${input.stage}/${input.name}/${attempt}`,
      stage: input.stage,
      name: input.name,
      status: 'pending',
      attempt,
      detail: input.detail,
    }
    jobs = [...jobs, settle(fresh, status, now)]
  }
  const next: Run = { ...run, jobs }
  const isOver = isDone(stageStatus(next, 'accept'))

  return {
    run: { ...next, endedAt: isOver ? (run.endedAt ?? now) : undefined },
    refused,
  }
}

export type AgentStart = {
  agentId: string
  type: string
  name: string
  prompt: string
  model?: string
  parentId?: string
}

export const startAgent = (run: Run, agent: AgentStart, now: number): Run => {
  if (run.jobs.some(job => job.agentId === agent.agentId)) {
    return resumeAgent(run, agent.agentId)
  }
  const stage = stageFor(run, agent.type, agent.parentId)
  const before = run.jobs.filter(
    job => job.stage === stage && job.name === agent.name,
  ).length
  const job: Job = {
    id: agent.agentId,
    stage,
    name: agent.name,
    status: 'running',
    attempt: before + 1,
    startedAt: now,
    agentId: agent.agentId,
    agentType: agent.type,
    model: agent.model,
    prompt: clip(agent.prompt, KEPT_TEXT),
    activity: [],
  }

  return { ...run, endedAt: undefined, jobs: [...run.jobs, job] }
}

const withAgent = (run: Run, agentId: string, edit: (job: Job) => Job): Run => ({
  ...run,
  jobs: run.jobs.map(job => (job.agentId === agentId ? edit(job) : job)),
})

export const resumeAgent = (run: Run, agentId: string): Run =>
  withAgent(run, agentId, job =>
    isDone(job.status) ? { ...job, status: 'running', endedAt: undefined } : job,
  )

export const endAgent = (
  run: Run,
  agentId: string,
  status: Status,
  report: string,
  now: number,
): Run =>
  withAgent(run, agentId, job => ({
    ...job,
    status,
    endedAt: now,
    report: report ? clip(report, KEPT_TEXT) : job.report,
    activity: job.activity?.map(one =>
      one.status === 'running' ? { ...one, status: 'failed' } : one,
    ),
  }))

export const startActivity = (run: Run, agentId: string, one: Activity): Run =>
  withAgent(run, agentId, job => ({
    ...job,
    activity: [...(job.activity ?? []), one].slice(-KEPT_ACTIVITY),
  }))

export const endActivity = (
  run: Run,
  agentId: string,
  id: string,
  status: Activity['status'],
): Run =>
  withAgent(run, agentId, job => ({
    ...job,
    activity: job.activity?.map(one => (one.id === id ? { ...one, status } : one)),
  }))

const TELLING = [
  'description',
  'command',
  'file_path',
  'pattern',
  'skill',
  'url',
  'query',
  'prompt',
]

/** One line for a tool call: its most telling argument. */
export const summarize = (input: Record<string, unknown>): string => {
  const key = TELLING.find(name => typeof input[name] === 'string')

  return key ? clip(String(input[key]).replace(/\s+/g, ' ').trim(), 160) : ''
}

export const elapsed = (from?: number, to?: number): string => {
  if (from === undefined || to === undefined) return ''
  const s = Math.max(0, Math.round((to - from) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)

  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

export const count = (tokens: number): string =>
  tokens < 1000
    ? `${tokens}`
    : tokens < 1e6
      ? `${(tokens / 1000).toFixed(1)}k`
      : `${(tokens / 1e6).toFixed(1)}M`
