import { describe, expect, it } from 'vitest'
import type { DownloadItem } from '@app/core/types'
import { welcomeDownload } from '@app/features/models/welcomeDownload'

const item = (id: string, state: DownloadItem['state']): DownloadItem => ({
  id,
  name: `${id}.gguf`,
  state,
  bytes: 0,
  total: 10,
  speed: 0
})

describe('welcomeDownload', () => {
  it('never shows the engine', () => {
    expect(welcomeDownload([item('engine-cuda', 'downloading')])).toBeUndefined()
  })

  it('leaves out what is done', () => {
    expect(welcomeDownload([item('a', 'done')])).toBeUndefined()
  })

  it('prefers a download that is moving to a paused one before it', () => {
    expect(welcomeDownload([item('a', 'paused'), item('b', 'downloading')])?.id).toBe('b')
  })

  it('prefers one that is waiting to a paused one before it', () => {
    expect(welcomeDownload([item('a', 'paused'), item('b', 'queued')])?.id).toBe('b')
  })

  it('takes the first of two paused ones', () => {
    expect(welcomeDownload([item('a', 'paused'), item('b', 'paused')])?.id).toBe('a')
  })
})
