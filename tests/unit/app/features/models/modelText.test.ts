import { describe, expect, it } from 'vitest'
import type { Choice } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import {
  failureCode,
  failureReason,
  kvCacheNote,
  parseWhole,
  pickerDetail,
  shortContext,
  shortReason,
  stateDot,
  oneDecimal,
  wholeGigabytes,
  nameTitle
} from '@app/features/models/modelText'

describe('nameTitle', () => {
  it.each([
    ['a name of its own', { id: 'Qwen3-8B-Q4_K_M', name: 'Qwen3 8B' }, 'Qwen3 8B\nQwen3-8B-Q4_K_M'],
    ['a name equal to the id', { id: 'Qwen3-8B', name: 'Qwen3-8B' }, 'Qwen3-8B']
  ])('has the whole name and the id for %s', (_, model, title) => {
    expect(nameTitle(model)).toBe(title)
  })
})

describe('failureReason', () => {
  it.each([
    [
      "core's message from its error body",
      { status: 409, data: { error: 'not_enough_space', message: 'Not enough free space.' } },
      'Not enough free space.'
    ],
    ['no connection to core', { status: 'CORE_UNAVAILABLE' }, 'The models service is not running'],
    [
      'a failed fetch',
      { status: 'FETCH_ERROR', error: 'TypeError: Failed to fetch' },
      'Could not reach the models service'
    ],
    [
      "an IPC error, without Electron's prefix",
      new Error("Error invoking remote method 'files:pick': Error: disk full"),
      'disk full'
    ],
    ['a plain string', 'something broke', 'something broke']
  ])('%s', (_case, error, expected) => {
    expect(failureReason(error)).toBe(expected)
  })
})

describe('failureCode', () => {
  it.each([
    ['a core error', { status: 409, data: { error: 'not_enough_space', message: 'no' } }, 'not_enough_space'],
    ['no connection to core', { status: 'CORE_UNAVAILABLE' }, null],
    ['an Error', new Error('disk full'), null]
  ])('%s', (_case, error, expected) => {
    expect(failureCode(error)).toBe(expected)
  })
})

describe('memory amounts', () => {
  it('rounds a total to whole gigabytes', () => {
    expect(wholeGigabytes(12282 * 1024 ** 2)).toBe(12)
  })

  it('gives an amount in gigabytes with one decimal and no unit', () => {
    expect(oneDecimal(4.6 * 1024 ** 3)).toBe('4.6')
  })
})

describe('parseWhole', () => {
  it.each([
    ['the lower end', '0', 0],
    ['the upper end', '32768', 32768],
    ['one below the range', '-1', undefined],
    ['one above the range', '32769', undefined],
    ['nothing', '', undefined],
    ['a fraction', '1.5', undefined],
    ['a sign', '-1', undefined],
    ['an exponent', '1e3', undefined],
    ['spaces around digits', ' 42 ', 42]
  ])('reads %s', (_case, text, expected) => {
    expect(parseWhole(text, 0, 32768)).toBe(expected)
  })

  it('keeps a range that does not start at 0', () => {
    expect(parseWhole('2047', 2048, 4096)).toBeUndefined()
    expect(parseWhole('2048', 2048, 4096)).toBe(2048)
  })
})

describe('kvCacheNote', () => {
  const pair = (cacheK: string, cacheV: string): Choice => ({
    context: 32768,
    capped: false,
    fit: 'fits',
    placement: 'gpu',
    ramBytes: 0,
    vramBytes: 0,
    tokensPerSecond: 0,
    source: 'estimate',
    cacheK,
    cacheV
  })

  it.each([
    ['Full', pair('f16', 'f16'), 'Full'],
    ['Half', pair('q8_0', 'q8_0'), 'Half'],
    ['Quarter', pair('q4_0', 'q4_0'), 'Quarter'],
    ['keys Half and values Quarter', pair('q8_0', 'q4_0'), 'Half / Quarter'],
    ['keys Full and values Half', pair('f16', 'q8_0'), undefined],
    ['another type', pair('iq4_nl', 'iq4_nl'), undefined],
    ['no choice', undefined, undefined]
  ])('says %s', (_case, choice, expected) => {
    expect(kvCacheNote(choice)).toBe(expected)
  })
})

describe('shortContext', () => {
  it.each([
    [32768, '32k'],
    [40960, '40k'],
    [1048576, '1M'],
    [50000, '50,000']
  ])('writes %i as %s', (tokens, text) => {
    expect(shortContext(tokens)).toBe(text)
  })
})

describe('shortReason', () => {
  it.each([
    ['The model stopped unexpectedly.', 'Stopped'],
    ['The GPU ran out of memory while loading. Try a smaller context or placement.', 'Not enough memory'],
    ['The PC ran out of memory while loading. Try a smaller context or placement.', 'Not enough memory'],
    ['The model took too long to load.', 'Timed out'],
    ['health check timed out after 2m0s', 'Failed to load'],
    ['The server stopped while loading.', 'Failed to load'],
    ['process exited before it was ready', 'Failed to load']
  ])('reads %j as %s', (error, text) => {
    expect(shortReason(error)).toBe(text)
  })
})

describe('pickerDetail', () => {
  const base: ModelInfo = {
    id: 'm',
    name: 'M',
    state: 'stopped',
    busy: false,
    sizeBytes: 5 * 1024 ** 3,
    kind: 'chat',
    moe: false,
    quant: 'Q4_K_M',
    tags: [],
    memory: null,
    context: { context: 32768 } as Choice,
    maxContext: null
  }

  it.each([
    ['a context', { ...base, quant: null }, '32k context'],
    ['a quant and a context: no quant, no size', base, '32k context'],
    ['no context choice', { ...base, context: null }, undefined]
  ])('%s', (_case, model, expected) => {
    expect(pickerDetail(model)).toBe(expected)
  })
})

describe('stateDot', () => {
  it('fills with brand when ready, pulses when loading, and is hollow when stopped', () => {
    expect(stateDot('ready')).toContain('bg-brand')
    expect(stateDot('loading')).toContain('animate-pulse')
    expect(stateDot('stopped')).not.toContain('bg-')
    expect(stateDot('stopped')).toContain('ring')
  })
})
