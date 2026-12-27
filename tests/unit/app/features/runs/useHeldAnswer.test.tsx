import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunSnapshot, TranscriptItem } from '@app/core/generated'
import { runView, type TranscriptEntry } from '@app/features/runs'
import { useHeldAnswer } from '@app/features/runs/useHeldAnswer'
import { applyMotion } from '@app/ui/motion'

const running: RunSnapshot = {
  id: 'r1',
  chatId: 'c1',
  state: 'running',
  profile: 'chat',
  model: 'tiny',
  seq: 1,
  error: null
}

const input = (seq: number): TranscriptItem => ({ kind: 'input', seq, runId: 'r1', time: 0, text: 'Hi' })
const answer = (seq: number, overrides: Partial<TranscriptItem> = {}): TranscriptItem => ({
  kind: 'answer',
  seq,
  runId: 'r1',
  time: 0,
  parts: [{ kind: 'text', text: 'Hello' }],
  partial: false,
  ...overrides
})

const entriesOf = (items: TranscriptItem[], run: RunSnapshot = running): TranscriptEntry[] =>
  runView({
    seq: 9,
    items,
    runs: [run],
    activeRun: run.state === 'running' ? run : null,
    context: {
      rev: 0,
      used: 0,
      size: 0,
      parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
      estimated: []
    }
  }).entries

const answering = entriesOf([input(1)])
const answered = entriesOf([input(1), answer(2)])

const hold = (
  entries: TranscriptEntry[]
): { shown(): TranscriptEntry[]; next(entries: TranscriptEntry[]): void } => {
  const { result, rerender } = renderHook((now: TranscriptEntry[]) => useHeldAnswer(now), {
    initialProps: entries
  })
  return { shown: () => result.current, next: rerender }
}

const pass = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('useHeldAnswer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    applyMotion(false)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the live entry, with the finished answer, for 750 ms', () => {
    const { shown, next } = hold(answering)
    expect(shown()).toBe(answering)

    next(answered)
    const held = [answered[0], { kind: 'live', key: 'live:r1', runId: 'r1', final: answered[1] }]
    expect(shown()).toEqual(held)
    // The run's end is another view of the same answer.
    next(entriesOf([input(1), answer(2)], { ...running, state: 'done' }))
    pass(749)
    expect(shown()).toEqual(held)

    pass(1)
    expect(shown()).toEqual(answered)
  })

  it('hands over the links that come while it holds the answer', () => {
    const { shown, next } = hold(answering)
    next(answered)
    const links = [{ from: 0, to: 5, attachmentId: 'a1', text: 'Hello' }]
    const linked = entriesOf([input(1), answer(2, { links })])

    next(linked)
    expect(shown().at(-1)).toMatchObject({ kind: 'live', final: { links } })
    pass(750)

    expect(shown().at(-1)).toMatchObject({ kind: 'answer', links })
  })

  it.each([
    ['a stopped answer', answer(2, { partial: true }), false],
    ['a failed answer', answer(2, { partial: true, failed: true }), false],
    ['an answer with animations off', answer(2), true]
  ])('shows %s at once', (_name, item, reduced) => {
    applyMotion(reduced)
    const { shown, next } = hold(answering)
    const finished = entriesOf([input(1), item])

    next(finished)

    expect(shown()).toEqual(finished)
  })

  it('does not hold an answer that was there from the start', () => {
    const { shown, next } = hold(answered)
    expect(shown()).toBe(answered)

    const later = entriesOf([input(1), answer(2)], { ...running, state: 'done' })
    next(later)

    expect(shown()).toBe(later)
  })

  it('does not hold an answer whose run goes on with its next input', () => {
    const { shown, next } = hold(entriesOf([input(1), input(2)]))
    const goesOn = entriesOf([input(1), input(2), answer(3)])
    expect(goesOn.filter((entry) => entry.kind === 'live')).toHaveLength(1)

    next(goesOn)

    expect(shown()).toBe(goesOn)
  })

  it('lets go of an answer when its run takes another input meanwhile', () => {
    const { shown, next } = hold(answering)
    next(answered)
    const goesOn = entriesOf([input(1), answer(2), input(3)])

    next(goesOn)

    expect(shown()).toBe(goesOn)
  })

  it('drops an answer that is retracted meanwhile', () => {
    const { shown, next } = hold(answering)
    next(answered)
    expect(shown()).toHaveLength(2)

    next([])

    expect(shown()).toEqual([])
  })
})
