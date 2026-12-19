import { expect, test } from 'claude-code/testing'

import { addRequest, addSource, split } from './usage'

const PANE = {
  plugin: 'engineering-workflow',
  component: 'Pane',
  requestId: 'pipeline',
  props: {
    title: 'Pipeline',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const TOOL = 'mcp__engineering-workflow__pipeline'
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

const engine = (on: any) => {
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('command.register', () => ({ value: { command: 'pipeline' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('agent.list', () => ({ value: [] }))
  on('tool.call', () => ({ result: {} }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer }))
}

const spawn = ($: any) =>
  $.agent.spawn({
    subagentType: 'engineering-workflow:reviewer',
    description: 'Review diff',
    prompt: 'Review the change.',
  })

test('jobs and agents show, and a press opens what an agent is doing', async ($, on) => {
  engine(on)
  const call = $.tool.call as any
  await call({
    tool: TOOL,
    title: 'Add login',
    risk: 'high',
    jobs: [{ stage: 'gate', name: 'Tests', status: 'passed', detail: '12 pass' }],
  })
  await spawn($)
  await call({ tool: 'Bash', command: 'git diff', agentId: 'a1' })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Add login/ })).toBeDefined()
    expect(await ui.find({ key: 'job-gate/Tests/1' })).toBeDefined()
    await ui.press({ key: 'job-a1' })
    expect(await ui.find({ type: 'Text', text: /git diff/ })).toBeDefined()
    expect(await ui.find({ key: 'open' })).toBeDefined()
    await ui.press({ key: 'back' })
    expect(await ui.find({ key: 'job-a1' })).toBeDefined()
    await ui.unmount()
  }
})

test('the panel shows each agent\'s own and shared tokens', async ($, on) => {
  engine(on)
  on('prompt.attachment', (_: unknown, e: any) => ({ text: e.text }))
  on('turn.step', async function* (_: unknown, e: any) {
    return {
      turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn',
      usage: { model: 'm', input_tokens: 0, output_tokens: 500, cache_creation_input_tokens: 30000, cache_read_input_tokens: 10000 },
    }
  } as any)
  const any = $ as any
  await any.tool.call({ tool: TOOL, title: 'Add login' })
  await any.prompt.attachment({ type: 'skill_listing', text: 'x'.repeat(9000), origin: { kind: 'engine' }, agentId: 'a1' })
  await spawn($)
  for await (const _ of any.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId: 'a1' })) void _
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /506 own \+ 40\.0k shared/ })).toBeDefined()
    await ui.press({ key: 'job-a1' })
    expect(await ui.find({ type: 'Text', text: /Skill descriptions/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /30\.0k of the first request was loaded new and 10\.0k reused/ })).toBeDefined()
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('tokens split into shared start and own work', async () => {
  const request = (input: number, read: number, output: number) => ({
    input_tokens: 0,
    cache_creation_input_tokens: input,
    cache_read_input_tokens: read,
    output_tokens: output,
  })
  // The first scout's real requests: 61,181 tokens by the engine's count.
  let book = addSource({}, 'a1', 'skill_listing', 30000)
  book = addRequest(book, 'a1', request(45608, 0, 384))
  book = addRequest(book, 'a1', request(10909, 45606, 1033))
  book = addSource(book, 'a1', 'skill_listing', 9999)
  book = addRequest(book, 'a1', request(2279, 56513, 1404))
  book = addRequest(book, 'a1', request(1514, 58790, 877))
  const used = book.a1
  if (!used) throw new Error('no usage')
  const job = {
    id: 'a1', stage: 'plan', name: 'x', status: 'passed', attempt: 1,
    prompt: 'x'.repeat(600),
  } as const
  const got = split(job, used)
  expect(got.own + got.shared).toBe(61181)
  expect(got.task).toBe(200)
  expect(got.shared).toBe(45408)
  expect(got.sources.reduce((n, one) => n + one.tokens, 0)).toBe(45408)
  expect(got.sources[1]).toEqual({ name: 'Skill descriptions', tokens: 10000 })
  // A compacted context shrinks; that is not new reading.
  const after = addRequest(book, 'a1', request(20000, 0, 10)).a1
  expect(after?.read).toBe(used.read)
})

test('an empty pane says how to start', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /No pipeline yet/ })).toBeDefined()
  await ui.unmount()
})

test('a subagent cannot report to the pipeline', async ($, on) => {
  engine(on)
  const ran = await ($.tool.call as any)({ tool: TOOL, title: 'x', agentId: 'a1' })
  expect(ran.deny).toMatch(/orchestrator/)
})

test('a gate rerun after failing is a second attempt', async ($, on) => {
  engine(on)
  const call = $.tool.call as any
  const gate = (status: string) => ({ stage: 'gate', name: 'Tests', status })
  await call({ tool: TOOL, title: 'Fix', jobs: [gate('failed')] })
  await call({ tool: TOOL, jobs: [gate('running')] })
  await call({ tool: TOOL, jobs: [gate('passed')] })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'job-gate/Tests/2' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /retried/ })).toBeDefined()
  await ui.unmount()
})
