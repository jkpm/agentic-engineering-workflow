export type Status =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'canceled'

export type Activity = {
  id: string
  at: number
  tool: string
  summary: string
  status: 'running' | 'passed' | 'failed'
}

export type Job = {
  id: string
  stage: string
  name: string
  status: Status
  attempt: number
  detail?: string
  startedAt?: number
  endedAt?: number
  /** Set for a subagent: its id, as `$.agent.list()` names it. */
  agentId?: string
  agentType?: string
  model?: string
  effort?: string
  tokens?: number
  prompt?: string
  report?: string
  activity?: Activity[]
}

/** One agent's tokens, as its model requests reported them. */
export type Usage = {
  /** Characters of starting context by source, before the first request. */
  chars: Record<string, number>
  /** Input of the first request, and how much of it came from the cache. */
  start: number
  startCached: number
  /** New input after the first request: tool results and messages. */
  read: number
  /** Output, thinking included. */
  wrote: number
  /** Earlier context sent again from the cache, over all later requests. */
  reread: number
  requests: number
  /** Size of the context after the last reply. */
  context: number
}

export type Run = {
  title: string
  risk?: string
  startedAt: number
  endedAt?: number
  jobs: Job[]
}

declare module 'claude-code' {
  interface PluginState {
    'engineering-workflow': {
      run: Shaped<Run | null>
      selected: string
      usage: Shaped<Record<string, Usage>>
      tick: number
    }
  }
}
