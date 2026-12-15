import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { RunView, TranscriptEntry } from '@app/features/runs'
import { useAnswerEnd } from '@app/features/chat/useAnswerEnd'

const live = (runId: string): TranscriptEntry => ({ kind: 'live', key: `live:${runId}`, runId })
const failedNotice = (runId: string): TranscriptEntry => ({
  kind: 'notice',
  key: `notice:${runId}`,
  runId,
  notice: 'failed',
  error: { code: 'backend_failed', message: 'x' },
  compact: false
})
const view = (...entries: TranscriptEntry[]): RunView => ({ seq: 1, entries, activeRun: null })

describe('useAnswerEnd', () => {
  it('does not stay failed when the next run is already answering, and that one is then stopped', () => {
    const { result, rerender } = renderHook(({ value }) => useAnswerEnd('c1', value), {
      initialProps: { value: view(live('r1')) }
    })

    rerender({ value: view(failedNotice('r1'), live('r2')) })
    expect(result.current.failed).toBe(false)

    rerender({ value: view(failedNotice('r1')) })
    expect(result.current.failed).toBe(false)
  })

  it('is failed when the failure is the last thing that happened', () => {
    const { result, rerender } = renderHook(({ value }) => useAnswerEnd('c1', value), {
      initialProps: { value: view(live('r1')) }
    })

    rerender({ value: view(failedNotice('r1')) })

    expect(result.current.failed).toBe(true)
  })
})
