import { describe, expect, it } from 'vitest'
import type { Choice } from '@app/core/generated'
import { modelMemory } from '@app/features/models/memoryText'

const gib = 1024 ** 3
const card = 12 * gib
const ram = 32 * gib

const choice = (extra: Partial<Choice>): Choice => ({
  capped: false,
  context: 32768,
  fit: 'fits',
  placement: 'gpu',
  ramBytes: 1 * gib,
  source: 'estimate',
  tokensPerSecond: 43.4,
  vramBytes: 8.9 * gib,
  ...extra
})

const text = (parts: readonly (string | number)[]): string =>
  parts.map((part) => (typeof part === 'number' ? (part / gib).toFixed(1) : part)).join('')

describe('modelMemory', () => {
  it('says unknown plainly, with an empty line', () => {
    const view = modelMemory(choice({ fit: 'unknown', tokensPerSecond: 0 }), card, ram)

    expect(text(view.parts)).toBe("Can't be estimated")
    expect(view.said).toBe("Can't be estimated")
    expect(view.speed).toBe('')
    expect(view.lineBytes).toBe(0)
    expect(view.tooBig).toBe(false)
  })

  it('names the graphics memory when it is the fuller pool, and draws a full line', () => {
    const view = modelMemory(choice({ fit: 'tooBig', vramBytes: 18.8 * gib, ramBytes: 2 * gib }), card, ram)

    expect(text(view.parts)).toBe('needs 18.8 of 12 GB')
    expect(view.said).toBe('Needs 18.8 GB of memory, more than this PC has')
    expect(view.tooBig).toBe(true)
    expect(view.lineBytes).toBe(card)
    expect(view.speed).toBe('')
  })

  it('names RAM when that is the fuller pool', () => {
    const view = modelMemory(
      choice({ fit: 'tooBig', placement: 'cpu', vramBytes: 0, ramBytes: 40 * gib }),
      card,
      ram
    )

    expect(text(view.parts)).toBe('needs 40.0 of 32 GB RAM')
    expect(view.said).toBe('Needs 40.0 GB of memory, more than this PC has')
  })

  it('says "available now" when the amount is below the total', () => {
    const view = modelMemory(choice({ fit: 'tooBig', vramBytes: 10.2 * gib, ramBytes: 3 * gib }), card, ram)

    expect(text(view.parts)).toBe('needs 10.2 of 12 GB')
    expect(view.said).toBe('Needs 10.2 GB of memory, more than is available now')
  })

  it('names RAM without a card, and draws no line', () => {
    const view = modelMemory(choice({ fit: 'tooBig', vramBytes: 0, ramBytes: 40 * gib }), null, ram)

    expect(text(view.parts)).toBe('needs 40.0 of 32 GB RAM')
    expect(view.lineBytes).toBeNull()
  })

  it.each([
    ['placement cpu', { placement: 'cpu', vramBytes: 0, ramBytes: 5.8 * gib }, card],
    ['no card', { ramBytes: 5.8 * gib }, null],
    ['no graphics memory used', { vramBytes: 0, ramBytes: 5.8 * gib }, card]
  ] as const)('shows RAM only for %s', (_case, extra, total) => {
    const view = modelMemory(choice(extra), total, ram)

    expect(text(view.parts)).toBe('5.8 of 32 GB RAM')
    expect(view.said).toBe('5.8 GB of 32 GB of RAM')
    expect(view.lineBytes).toBe(total === null ? null : 0)
  })

  it('shows what fits in graphics memory, and draws it', () => {
    const view = modelMemory(choice({}), card, ram)

    expect(text(view.parts)).toBe('8.9 of 12 GB')
    expect(view.said).toBe('8.9 GB of 12 GB of graphics memory')
    expect(view.lineBytes).toBe(8.9 * gib)
  })

  it('shows the part that spills into RAM when slower', () => {
    const view = modelMemory(choice({ fit: 'slower', vramBytes: 7.6 * gib, ramBytes: 11.2 * gib }), card, ram)

    expect(text(view.parts)).toBe('7.6 of 12 GB + 11.2 GB RAM')
    expect(view.said).toBe('7.6 GB of 12 GB of graphics memory, 11.2 GB of RAM')
    expect(view.lineBytes).toBe(7.6 * gib)
  })

  it.each([
    ['an estimate', { source: 'estimate', tokensPerSecond: 43.4 }, ' · ~43 tok/s'],
    ['a measurement', { source: 'measured', tokensPerSecond: 43.4 }, ' · 43 tok/s'],
    ['a slow one, at least 1', { source: 'estimate', tokensPerSecond: 0.2 }, ' · ~1 tok/s'],
    ['none', { source: 'unknown', tokensPerSecond: 0 }, '']
  ] as const)('writes the speed of %s', (_case, extra, speed) => {
    expect(modelMemory(choice(extra), card, ram).speed).toBe(speed)
  })
})
