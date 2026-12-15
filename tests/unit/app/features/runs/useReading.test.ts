import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useReading } from '@app/features/runs'
import type { LiveAnswer } from '@app/features/runs'

type Progress = LiveAnswer['progress']

describe('useReading', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })
  afterEach(() => vi.useRealTimers())

  const progress = (since: number, processed = 600): Progress => ({ processed, total: 1000, since })

  it('is null during the first second, then the share read', () => {
    const value = progress(Date.now())
    const { result } = renderHook(() => useReading(value))

    act(() => vi.advanceTimersByTime(999))
    expect(result.current).toBeNull()

    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(0.6)
  })

  it('never goes past 1', () => {
    const value = progress(Date.now() - 5000, 1200)
    const { result } = renderHook(() => useReading(value))

    expect(result.current).toBe(1)
  })

  it('waits again for a new since', () => {
    const { result, rerender } = renderHook(({ value }: { value: Progress }) => useReading(value), {
      initialProps: { value: progress(Date.now()) }
    })
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(0.6)

    rerender({ value: progress(Date.now()) })
    expect(result.current).toBeNull()

    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(0.6)
  })

  it('is null without progress', () => {
    const { result } = renderHook(() => useReading(undefined))

    expect(result.current).toBeNull()
  })
})
