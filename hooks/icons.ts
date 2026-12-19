import type { Run, Status } from '../types'
import { STAGES, stageStatus } from './pipeline'

export const LOOK: Record<Status, { hex: string; color: string; glyph: string; word: string }> = {
  pending: { hex: '#8b8b93', color: 'inactive', glyph: '○', word: 'Pending' },
  running: { hex: '#3b82f6', color: 'suggestion', glyph: '◐', word: 'Running' },
  waiting: { hex: '#d98b1f', color: 'warning', glyph: '‖', word: 'Needs you' },
  passed: { hex: '#2da160', color: 'success', glyph: '✓', word: 'Passed' },
  failed: { hex: '#e0442c', color: 'error', glyph: '✕', word: 'Failed' },
  skipped: { hex: '#8b8b93', color: 'inactive', glyph: '»', word: 'Skipped' },
  canceled: { hex: '#8b8b93', color: 'inactive', glyph: '⊘', word: 'Canceled' },
}

const line = (d: string, hex: string) =>
  `<path d="${d}" fill="none" stroke="${hex}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`

const MARK: Record<Status, (hex: string) => string> = {
  pending: () => '',
  running: hex => `<path d="M8 4 A4 4 0 0 1 8 12 Z" fill="${hex}"/>`,
  waiting: hex => line('M6.5 5.5 V10.5 M9.5 5.5 V10.5', hex),
  passed: hex => line('M5 8.2 L7.2 10.3 L11 6', hex),
  failed: hex => line('M5.7 5.7 L10.3 10.3 M10.3 5.7 L5.7 10.3', hex),
  skipped: hex => line('M5.2 5.7 L7.5 8 L5.2 10.3 M8.5 5.7 L10.8 8 L8.5 10.3', hex),
  canceled: hex => line('M5 11 L11 5', hex),
}

/** A status mark on a 16 by 16 grid: a tinted ring with a glyph. */
const mark = (status: Status): string => {
  const { hex } = LOOK[status]

  return `<circle cx="8" cy="8" r="7" fill="${hex}" fill-opacity="0.14" stroke="${hex}" stroke-width="1.5"/>${MARK[status](hex)}`
}

export const icon = (status: Status): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">${mark(status)}</svg>`

const STEP = 62

/** The stages as one connected row, as a merge request shows its pipeline. */
export const graph = (run: Run): string => {
  const width = STEP * STAGES.length
  const all = STAGES.map(stage => stageStatus(run, stage.id))
  const links = all
    .slice(1)
    .map((_, at) => {
      const x = STEP * at + STEP / 2 + 13
      const before = all[at] ?? 'pending'
      const hex = before === 'passed' ? LOOK.passed.hex : LOOK.pending.hex

      return `<line x1="${x}" y1="14" x2="${x + STEP - 26}" y2="14" stroke="${hex}" stroke-opacity="0.6" stroke-width="2"/>`
    })
    .join('')
  const nodes = STAGES.map((stage, at) => {
    const status = all[at] ?? 'pending'
    const x = STEP * at + STEP / 2

    return `<g transform="translate(${x - 11} 3) scale(1.375)">${mark(status)}</g><text x="${x}" y="42" text-anchor="middle" font-family="-apple-system, system-ui, sans-serif" font-size="11" fill="${status === 'pending' ? '#8b8b93' : LOOK[status].hex}">${stage.name}</text>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="48" viewBox="0 0 ${width} 48">${links}${nodes}</svg>`
}
