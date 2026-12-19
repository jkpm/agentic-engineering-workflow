import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Job, Run, Status } from '../types'
import { graph, icon, LOOK } from './icons'
import {
  applyJobs,
  clip,
  count,
  elapsed,
  endActivity,
  endAgent,
  isDone,
  latest,
  resumeAgent,
  runStatus,
  STAGES,
  stageStatus,
  startActivity,
  startAgent,
  summarize,
} from './pipeline'
import type { JobInput } from './pipeline'
import { addRequest, addSource, split } from './usage'

const PANE = 'pipeline'
const OWN = 'engineering-workflow:'
const WIDE = 120

const run = atom({ plugin: 'engineering-workflow', key: 'run' } as const, null, {
  shape: 'run-1',
})
const selected = atom(
  { plugin: 'engineering-workflow', key: 'selected' } as const,
  '',
)
const usage = atom(
  { plugin: 'engineering-workflow', key: 'usage' } as const,
  {},
  { shape: 'usage-1' },
)
const tick = atom({ plugin: 'engineering-workflow', key: 'tick' } as const, 0)

const edit =
  (change: (now: Run) => Run) =>
  (value: Run | null): Run | null =>
    value ? change(value) : value

const titleOf = (value: Run): string => `Pipeline: ${clip(value.title, 40)}`

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'pipeline',
      title: 'Pipeline',
      description: `Reports progress of the engineering-workflow skill to its pipeline pane, beside the chat. For the orchestrator (main conversation) while that skill runs.

Pass \`title\` to start a new pipeline, which clears the last one and opens the pane. Pass \`jobs\` to add jobs or change them; a job is found by its stage and name. Moving a finished job back to running records a new attempt.

Subagents appear by themselves, named by their Agent call's \`description\`: don't add them. To mark what a finished subagent concluded, pass a job with its stage and that same name, such as status "failed", detail "2 confirmed findings".`,
      inputSchema: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Starts a new pipeline: the task in a few words',
          },
          risk: { type: 'string', enum: ['low', 'normal', 'high'] },
          jobs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                stage: { type: 'string', enum: STAGES.map(stage => stage.id) },
                name: { type: 'string' },
                status: {
                  type: 'string',
                  enum: [
                    'pending',
                    'running',
                    'waiting',
                    'passed',
                    'failed',
                    'skipped',
                  ],
                  description: '"waiting" means waiting for the user',
                },
                detail: {
                  type: 'string',
                  description: 'One or two lines: the command and its result',
                },
              },
              required: ['stage', 'name', 'status'],
            },
          },
        },
      },
      searchHint: 'engineering-workflow progress pane stages jobs',
    })
    await $.command.register({
      name: 'pipeline',
      description: 'Show the engineering workflow pipeline',
    })

    // A resumed conversation brings its pipeline back, but not its agents.
    if (await read($, run)) {
      const held = await $.agent.list()
      const isLive = (id: string) =>
        held.some(
          one =>
            one.id === id &&
            !['completed', 'failed', 'killed'].includes(one.status),
        )
      const now = await $.clock.now()
      await update(
        $,
        run,
        edit(value => ({
          ...value,
          jobs: value.jobs.map(job =>
            job.agentId && job.status === 'running' && !isLive(job.agentId)
              ? { ...job, status: 'canceled' as Status, endedAt: now }
              : job,
          ),
        })),
        { lasts: 'transcript' },
      )
    }

    // Elapsed times and token counts move only while something runs.
    $.clock.every(2000, async () => {
      const value = await read($, run)
      const live = value?.jobs.some(job => job.status === 'running')
      if (!value || !live) return
      const agents = await $.agent.list()
      const now = await $.clock.now()
      await update($, run, held =>
        held && {
          ...held,
          jobs: held.jobs.map(job => {
            const agent = agents.find(one => one.id === job.agentId)
            if (!agent) return job
            const isKilled = agent.status === 'killed' && job.status === 'running'

            return {
              ...job,
              model: agent.model ?? job.model,
              effort:
                agent.effort === undefined ? job.effort : String(agent.effort),
              tokens: agent.tokenCount || job.tokens,
              ...(isKilled ? { status: 'canceled' as Status, endedAt: now } : {}),
            }
          }),
        }, { lasts: 'transcript' })
      await update($, tick, () => now)
    })

    return next(e)
  })

  on('command.run', { command: 'pipeline' }, async $ => {
    const value = await read($, run)
    await $.ui.open({ id: PANE, title: value ? titleOf(value) : 'Pipeline' })

    return { text: 'Pipeline pane opened.' }
  })

  on(
    'tool.call',
    { tool: 'mcp__engineering-workflow__pipeline' },
    async ($, e) => {
      if (e.agentId !== undefined) {
        return { deny: 'Only the orchestrator reports to the pipeline.' }
      }
      const input = e as unknown as {
        title?: string
        risk?: string
        jobs?: JobInput[]
      }
      const jobs = Array.isArray(input.jobs) ? input.jobs : []
      const now = await $.clock.now()
      if (!input.title && !(await read($, run))) {
        return { deny: 'No pipeline yet: pass `title` to start one.' }
      }
      let refused: string[] = []
      await update($, run, held => {
        const base: Run =
          input.title || !held
            ? { title: input.title ?? 'Task', startedAt: now, jobs: [] }
            : held
        const done = applyJobs(
          { ...base, risk: input.risk ?? base.risk },
          jobs,
          now,
        )
        refused = done.refused

        return done.run
      }, { lasts: 'transcript' })
      const value = await read($, run)
      if (input.title && value) {
        await update($, selected, () => '')
        void $.ui.open({ id: PANE, title: titleOf(value) })
      }

      return {
        result: refused.length
          ? `Updated, except (unknown stage or status): ${refused.join('; ')}`
          : 'Updated.',
      }
    },
  )

  on('agent.spawn', async ($, e, next) => {
    const ran = await next(e)
    if (!ran.agentId) return ran
    const now = await $.clock.now()
    const isOwn = e.subagentType.startsWith(OWN)
    const before = await read($, run)
    if (!before && !isOwn) return ran
    const agent = {
      agentId: ran.agentId,
      type: e.subagentType,
      name: e.description || e.subagentType,
      prompt: e.prompt,
      model: ran.model,
      parentId: e.parentAgentId,
    }
    // A finished pipeline keeps its record: later, unrelated agents stay out.
    if (before?.endedAt && !isOwn) return ran
    await update($, run, held =>
      startAgent(
        held ?? { title: 'Engineering workflow', startedAt: now, jobs: [] },
        agent,
        now,
      ), { lasts: 'transcript' })
    if (!before) void $.ui.open({ id: PANE, title: 'Pipeline' })

    return ran
  })

  // Kept for every agent: its first context can arrive before its job does.
  on('prompt.attachment', async ($, e, next) => {
    const ran = await next(e)
    const id = e.agentId
    const length = ran.text?.length ?? 0
    if (id !== undefined && length > 0) {
      await update($, usage, held => addSource(held, id, e.type, length), {
        lasts: 'transcript',
      })
    }

    return ran
  })

  on('turn.step', async function* ($, e, next) {
    const ran = yield* next(e)
    const id = e.agentId
    const used = ran.usage
    if (id !== undefined && used) {
      await update($, usage, held => addRequest(held, id, used), {
        lasts: 'transcript',
      })
    }

    return ran
  })

  on('turn.start', async ($, e, next) => {
    const id = e.agentId
    if (id !== undefined) {
      await update($, run, edit(held => resumeAgent(held, id)), { lasts: 'transcript' })
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const id = e.agentId
    if (id !== undefined && (await read($, run))) {
      const status: Status =
        e.reason === 'answer'
          ? 'passed'
          : e.reason === 'aborted'
            ? 'canceled'
            : 'failed'
      const now = await $.clock.now()
      await update(
        $,
        run,
        edit(held => endAgent(held, id, status, e.answer, now)), { lasts: 'transcript' })
    }

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    const value = id === undefined ? null : await read($, run)
    if (id === undefined || !value?.jobs.some(job => job.agentId === id)) {
      return next(e)
    }
    const call = e.tool_use_id
    const at = await $.clock.now()
    const summary = summarize(e as unknown as Record<string, unknown>)
    await update(
      $,
      run,
      edit(held =>
        startActivity(held, id, {
          id: call,
          at,
          tool: String(e.tool),
          summary,
          status: 'running',
        }),
      ), { lasts: 'transcript' })
    const ran = await next(e)
    const hasFailed = ran.deny !== undefined || ran.isError === true
    await update(
      $,
      run,
      edit(held => endActivity(held, id, call, hasFailed ? 'failed' : 'passed')), { lasts: 'transcript' })

    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Markdown } = ui
    const value = await read($, run)
    const picked = await read($, selected)
    const book = await read($, usage)
    await read($, tick)
    const now = await $.clock.now()

    if (!value) {
      return (
        <Box flexDirection="column" gap={1} padding={1}>
          <Text bold>No pipeline yet</Text>
          <Text dimColor>
            Run /engineering-workflow with a task. Its stages and agents appear
            here.
          </Text>
        </Box>
      )
    }

    const Mark = (status: Status) =>
      'Svg' in ui ? (
        <ui.Svg
          source={icon(status)}
          alt={LOOK[status].word}
          width={16}
          height={16}
        />
      ) : (
        <Text color={LOOK[status].color}>{LOOK[status].glyph}</Text>
      )

    const facts = (job: Job): string =>
      [
        job.agentType?.replace(OWN, ''),
        job.model?.replace('claude-', ''),
        elapsed(job.startedAt, job.endedAt ?? now),
        job.attempt > 1 ? `attempt ${job.attempt}` : '',
      ]
        .filter(Boolean)
        .join(' · ')

    const tokensOf = (one: Job) => {
      const used = one.agentId ? book[one.agentId] : undefined

      return used && used.requests > 0 ? { used, ...split(one, used) } : undefined
    }

    const brief = (one: Job): string => {
      const held = tokensOf(one)
      if (held) {
        return `${count(held.own)} own + ${count(held.shared)} shared tokens`
      }

      return one.tokens ? `${count(one.tokens)} tokens, not split` : ''
    }

    const Row = (name: string, tokens: string, isSub = false) => (
      <Box justifyContent="space-between" gap={2} paddingLeft={isSub ? 2 : 0}>
        <Text dimColor={isSub}>{name}</Text>
        <Text dimColor={isSub}>{tokens}</Text>
      </Box>
    )

    const Bar = (own: number, shared: number) => {
      const part = Math.round((100 * own) / Math.max(1, own + shared))

      return (
        <Box
          width="100%"
          height={e.surface === 'terminal' ? 1 : 0.3}
          backgroundColor="promptBorder"
        >
          <Box width={`${part}%`} backgroundColor="suggestion" />
        </Box>
      )
    }

    const Tokens = (one: Job) => {
      const held = tokensOf(one)
      if (!held) return null
      const { used } = held
      const fresh = used.start - used.startCached

      return (
        <Box flexDirection="column" gap={1}>
          <Text bold>Tokens</Text>
          {Bar(held.own, held.shared)}
          <Box flexDirection="column">
            {Row('Own work', count(held.own))}
            {Row('Task from the orchestrator', `≈${count(held.task)}`, true)}
            {Row('Tool results and messages read', count(used.read), true)}
            {Row('Written, with thinking', count(used.wrote), true)}
          </Box>
          <Box flexDirection="column">
            {Row('Shared start', count(held.shared))}
            {held.sources.map(from =>
              Row(from.name, `≈${count(from.tokens)}`, true),
            )}
          </Box>
          <Text dimColor size="footnote">
            {`Shared start is what Claude Code gives an agent before its task. Each agent loads its own copy: here ${count(fresh)} of the first request was loaded new and ${count(used.startCached)} reused from cache.`}
          </Text>
          <Text dimColor size="footnote">
            {used.requests > 1
              ? `${used.requests} requests. The later ones reread ${count(used.reread)} from cache, at a much lower rate; not included above. ≈ marks estimates.`
              : '1 request. ≈ marks estimates.'}
          </Text>
        </Box>
      )
    }

    const job = value.jobs.find(one => one.id === picked)
    if (job) {
      const agentId = job.agentId
      const activity = job.activity ?? []

      return (
        <Box flexDirection="column" gap={1} padding={1}>
          <Box>
            <Button
              key="back"
              plain
              hotkey="b"
              label="‹ All jobs"
              onPress={() => update($, selected, () => '')}
            />
          </Box>
          <Box gap={1} alignItems="center">
            {Mark(job.status)}
            <Text bold>{job.name}</Text>
            <Text color={LOOK[job.status].color}>{LOOK[job.status].word}</Text>
          </Box>
          <Text dimColor>
            {[facts(job), job.effort && `${job.effort} effort`]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {job.detail ? <Text>{job.detail}</Text> : null}
          {agentId ? (
            <Box>
              <Button
                key="open"
                label="Open conversation"
                onPress={async () => {
                  const shown = await $.ui.view({ agentId })
                  if ('deny' in shown && shown.deny) $.ui.toast(shown.deny)
                }}
              />
            </Box>
          ) : null}
          {Tokens(job)}
          {agentId ? <Text bold>Activity</Text> : null}
          {agentId && activity.length === 0 ? (
            <Text dimColor>
              {isDone(job.status) ? 'No tools used.' : 'Thinking…'}
            </Text>
          ) : null}
          {activity.length > 0 ? (
            <Box
              flexDirection="column"
              paddingX={1}
              backgroundColor="userMessageBackground"
            >
              {activity.slice(-30).map(one => (
                <Box gap={1}>
                  <Text mono dimColor>
                    {elapsed(job.startedAt, one.at).padStart(6)}
                  </Text>
                  <Text mono color={LOOK[one.status].color}>
                    {LOOK[one.status].glyph}
                  </Text>
                  <Text mono wrap="truncate-end">
                    {one.tool} {one.summary}
                  </Text>
                </Box>
              ))}
            </Box>
          ) : null}
          {job.report ? <Text bold>Report</Text> : null}
          {job.report ? <Markdown text={job.report} /> : null}
          {job.prompt ? <Text bold>Task given</Text> : null}
          {job.prompt ? <Markdown text={job.prompt} /> : null}
        </Box>
      )
    }

    const Card = (one: Job, isOld: boolean) => {
      const doing = one.activity?.[one.activity.length - 1]
      const note =
        one.status === 'running' && doing
          ? `${doing.tool} ${doing.summary}`
          : (one.detail ?? '')

      return (
        <Button
          key={`job-${one.id}`}
          plain
          label={`${one.name}, ${LOOK[one.status].word}`}
          onPress={() => update($, selected, () => one.id)}
        >
          <Box
            flexDirection="column"
            paddingX={1}
            borderStyle="round"
            borderColor={one.status === 'waiting' ? 'warning' : 'promptBorder'}
          >
            <Box gap={1} alignItems="center">
              {Mark(one.status)}
              <Text wrap="truncate-end" dimColor={isOld}>
                {one.name}
              </Text>
            </Box>
            <Text dimColor size="footnote" wrap="truncate-end">
              {isOld ? `retried · ${facts(one)}` : facts(one)}
            </Text>
            {brief(one) ? (
              <Text dimColor size="footnote" wrap="truncate-end">
                {brief(one)}
              </Text>
            ) : null}
            {note ? (
              <Text dimColor size="footnote" wrap="truncate-end">
                {note}
              </Text>
            ) : null}
          </Box>
        </Button>
      )
    }

    const status = runStatus(value)
    const agents = value.jobs.filter(one => one.agentId)
    const totals = agents.reduce(
      (sum, one) => {
        const held = tokensOf(one)

        return {
          own: sum.own + (held?.own ?? 0),
          shared: sum.shared + (held?.shared ?? 0),
        }
      },
      { own: 0, shared: 0 },
    )
    const isWide = (e.props.bodyColumns ?? 0) >= WIDE
    const current = latest(value.jobs)

    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Box gap={1} alignItems="center">
          {Mark(status)}
          <Text bold>{value.title}</Text>
          <Text color={LOOK[status].color}>{LOOK[status].word}</Text>
        </Box>
        <Text dimColor>
          {[
            value.risk && `${value.risk} risk`,
            elapsed(value.startedAt, value.endedAt ?? now),
            `${agents.length} agent${agents.length === 1 ? '' : 's'}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {totals.shared > 0 ? (
          <Box flexDirection="column" gap={1}>
            {Bar(totals.own, totals.shared)}
            <Text dimColor>
              {`Agent tokens: ${count(totals.own)} own work, ${count(totals.shared)} shared start`}
            </Text>
          </Box>
        ) : null}
        {'Svg' in ui ? (
          <ui.Svg
            source={graph(value)}
            alt={STAGES.map(
              one => `${one.name}: ${LOOK[stageStatus(value, one.id)].word}`,
            ).join(', ')}
          />
        ) : null}
        <Box
          flexDirection={isWide ? 'row' : 'column'}
          gap={1}
          alignItems={isWide ? 'flex-start' : 'stretch'}
        >
          {STAGES.map(stage => {
            const jobs = value.jobs.filter(one => one.stage === stage.id)
            const state = stageStatus(value, stage.id)

            return (
              <Box
                flexDirection="column"
                {...(isWide ? { width: `${Math.floor(100 / STAGES.length)}%` } : {})}
              >
                <Box gap={1} alignItems="center">
                  {isWide || jobs.length === 0 ? Mark(state) : null}
                  <Text bold={jobs.length > 0} dimColor={jobs.length === 0}>
                    {stage.name}
                  </Text>
                </Box>
                {jobs.map(one => Card(one, !current.includes(one)))}
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })
}
