import { describe, expect, it } from 'vitest'
import type { DownloadItem } from '@app/core/types'
import type { CatalogEntry } from '@app/features/models/catalogView'
import { progressText, shortOfSpace, stoppedReason } from '@app/features/models/setupText'

const GB = 1024 ** 3

const item = (patch: Partial<DownloadItem> = {}): DownloadItem => ({
  id: 'qwen3-8b',
  name: 'qwen3-8b.gguf',
  state: 'downloading',
  bytes: 1 * GB,
  total: 5 * GB,
  speed: 0,
  ...patch
})

const entry = (patch: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id: 'qwen3-8b',
  name: 'Qwen3 8B',
  summary: '',
  tags: ['chat'],
  licence: 'MIT',
  sizeBytes: 5 * GB,
  needsGB: 7,
  rank: 1,
  fit: 'fits',
  installed: false,
  diskShortBytes: 0,
  ...patch
})

describe('progressText', () => {
  it.each([
    ['no speed known', 0, '1.0 of 5.0 GB'],
    ['30 s left', (4 * GB) / 30, '1.0 of 5.0 GB · less than 1 min left'],
    ['60 s left', (4 * GB) / 60, '1.0 of 5.0 GB · 1 min left'],
    ['61 s left', (4 * GB) / 61, '1.0 of 5.0 GB · 2 min left']
  ])('with %s', (_case, speed, expected) => {
    expect(progressText(item({ speed }))).toBe(expected)
  })
})

describe('stoppedReason', () => {
  it.each([
    ['an error with a text', item({ state: 'error', error: 'Disk full' }), 'disk full'],
    ['an error without one', item({ state: 'error' }), 'something went wrong'],
    ['a pause core made', item({ state: 'paused', error: 'No connection' }), 'no connection'],
    ['a pause the user made', item({ state: 'paused' }), null],
    ['a running download', item(), null]
  ])('for %s', (_case, download, expected) => {
    expect(stoppedReason(download)).toBe(expected)
  })
})

describe('shortOfSpace', () => {
  it.each([
    ['no engine: what the catalog says', entry({ diskShortBytes: 2 * GB }), 0, 1 * GB, 2 * GB],
    ['an engine on top of what is missing', entry({ diskShortBytes: 2 * GB }), 0.7 * GB, 1 * GB, 2.7 * GB],
    ['an engine that tips it over', entry(), 0.7 * GB, 7 * GB, 0.7 * GB],
    ['room for both', entry(), 0.7 * GB, 100 * GB, 0],
    ['the space unknown', entry(), 0.7 * GB, null, 0]
  ])('%s', (_case, catalogEntry, engine, free, expected) => {
    expect(shortOfSpace(catalogEntry, engine, free)).toBeCloseTo(expected, 0)
  })
})
