import { describe, expect, it } from 'vitest'
import type { DownloadItem } from '@app/core/types'
import { welcomeEmber } from '@app/features/models/welcomeEmber'

const item = (patch: Partial<DownloadItem>): DownloadItem => ({
  id: 'qwen3-8b',
  name: 'qwen3-8b.gguf',
  state: 'downloading',
  bytes: 0,
  total: 4,
  speed: 0,
  ...patch
})

describe('welcomeEmber', () => {
  it.each<[string, DownloadItem | undefined, ReturnType<typeof welcomeEmber>]>([
    ['no item', undefined, { state: 'idle' }],
    ['queued with no bytes', item({ state: 'queued' }), { state: 'loading' }],
    [
      'queued behind a finished engine',
      item({ state: 'queued', bytes: 1 }),
      { state: 'loading', progress: 0.25 }
    ],
    ['downloading', item({ bytes: 1 }), { state: 'loading', progress: 0.25 }],
    ['downloading with every byte', item({ bytes: 4 }), { state: 'loading' }],
    ['verifying with every byte', item({ state: 'verifying', bytes: 4 }), { state: 'loading' }],
    ['an unknown total', item({ bytes: 1, total: 0 }), { state: 'loading' }],
    ['paused', item({ state: 'paused', bytes: 1 }), { state: 'sleeping' }],
    ['paused with a reason', item({ state: 'paused', bytes: 1, error: 'No connection' }), { state: 'error' }],
    ['an error', item({ state: 'error', error: 'dropped' }), { state: 'error' }],
    ['done', item({ state: 'done', bytes: 4 }), { state: 'loading', progress: 1 }]
  ])('%s', (_name, download, expected) => {
    expect(welcomeEmber(download)).toStrictEqual(expected)
  })
})
