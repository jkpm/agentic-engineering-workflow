import type { Job, Usage } from '../types'

/** Characters per token, roughly; only ever used to split a measured total. */
const CHARS = 3

/** Where the parts of an agent's starting context come from. */
const SOURCES: Record<string, string> = {
  skill_listing: 'Skill descriptions',
  deferred_tools_delta: 'Names of on-demand tools',
  instructions: 'CLAUDE.md files',
  nested_memory: 'CLAUDE.md files',
}
const OTHER = 'Environment and reminders'
const REST = 'System prompt and tool definitions'

export type Request = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

const none = (): Usage => ({
  chars: {},
  start: 0,
  startCached: 0,
  read: 0,
  wrote: 0,
  reread: 0,
  requests: 0,
  context: 0,
})

type Book = Record<string, Usage>
const KEPT = 100

const put = (book: Book, id: string, edit: (held: Usage) => Usage): Book => {
  const { [id]: held, ...others } = book

  return Object.fromEntries(
    [...Object.entries(others), [id, edit(held ?? none())] as const].slice(-KEPT),
  )
}

/** Counts a piece of context the engine adds before the first request. */
export const addSource = (
  book: Book,
  id: string,
  type: string,
  length: number,
): Book => {
  if ((book[id]?.requests ?? 0) > 0) return book
  const name = SOURCES[type] ?? OTHER

  return put(book, id, held => ({
    ...held,
    chars: { ...held.chars, [name]: (held.chars[name] ?? 0) + length },
  }))
}

/**
 * Adds one model request. The first one's input is the starting context; after
 * that, only what a request holds beyond the last one and its reply is new.
 */
export const addRequest = (book: Book, id: string, used: Request): Book =>
  put(book, id, held => {
    const cached = used.cache_read_input_tokens
    const context = used.input_tokens + used.cache_creation_input_tokens + cached
    const isFirst = held.requests === 0

    return {
      ...held,
      start: isFirst ? context : held.start,
      startCached: isFirst ? cached : held.startCached,
      // Less than before means the context was compacted: nothing new to count.
      read: isFirst ? 0 : held.read + Math.max(0, context - held.context),
      reread: isFirst ? 0 : held.reread + cached,
      wrote: held.wrote + used.output_tokens,
      requests: held.requests + 1,
      context: context + used.output_tokens,
    }
  })

export type Split = {
  shared: number
  own: number
  task: number
  sources: { name: string; tokens: number }[]
}

/** The starting context by source, the rest of it being prompt and tools. */
export const split = (job: Job, used: Usage): Split => {
  const task = Math.min(
    used.start,
    Math.round((job.prompt?.length ?? 0) / CHARS),
  )
  const shared = used.start - task
  const guess = Object.entries(used.chars).map(([name, chars]) => ({
    name,
    tokens: Math.round(chars / CHARS),
  }))
  const sum = guess.reduce((all, one) => all + one.tokens, 0)
  const scale = sum > shared ? shared / sum : 1
  const known = guess.map(one => ({
    ...one,
    tokens: Math.round(one.tokens * scale),
  }))
  const rest = shared - known.reduce((all, one) => all + one.tokens, 0)

  return {
    shared,
    task,
    own: task + used.read + used.wrote,
    sources: [{ name: REST, tokens: Math.max(0, rest) }, ...known]
      .filter(one => one.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens),
  }
}
