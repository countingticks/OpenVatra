import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEvenText } from '@app/features/runs/useEvenText'
import { applyMotion } from '@app/ui/motion'
import { endFakeFrames } from '../../../endFakeFrames'

const even = (text: string): ReturnType<typeof renderHook<ReturnType<typeof useEvenText>, Props>> =>
  renderHook((props: Props) => useEvenText(props.text, props.ended ?? false), { initialProps: { text } })

interface Props {
  text: string
  ended?: boolean
}

const frame = (): void => {
  act(() => {
    vi.advanceTimersToNextFrame()
  })
}

describe('useEvenText', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    applyMotion(false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    endFakeFrames()
  })

  it('lets the words out over frames, and keeps its result on frames that let nothing out', () => {
    const { result, rerender } = even('')
    rerender({ text: 'one two ' })
    expect(result.current.text).toBe('')

    const results = [result.current]
    for (let i = 0; i < 30; i++) {
      frame()
      if (result.current !== results.at(-1)) results.push(result.current)
    }

    expect(results.map((one) => one.text)).toEqual(['', 'one ', 'one two '])
    expect(results[1].fresh).toEqual([{ from: 0, to: 4, age: 0 }])
  })

  it('with whole, has the first text out at once and lets the rest out word by word', () => {
    const { result, rerender } = renderHook(({ text }: { text: string }) => useEvenText(text, false, true), {
      initialProps: { text: 'one two ' }
    })
    expect(result.current).toEqual({ text: 'one two ', fresh: [] })

    rerender({ text: 'one two three four ' })
    frame()

    expect(result.current.text).toBe('one two three ')
    expect(result.current.fresh).toMatchObject([{ from: 8, to: 14 }])
  })

  it('lets nothing out on a frame less than 31 ms after the last step, and counts its time in the next', () => {
    const { result } = even('some words '.repeat(15))
    frame()
    const first = result.current
    expect(first.fresh[0].age).toBe(16)

    frame()
    expect(result.current).toBe(first)

    frame()
    expect(result.current.text.length).toBeGreaterThan(first.text.length)
    expect(result.current.fresh[0].age).toBe(48)
  })

  it('lets all of it out within 300 ms once the text has ended', () => {
    const text = 'some words '.repeat(15) + 'end'
    const { result, rerender } = even(text)
    frame()
    expect(result.current.text.length).toBeLessThan(text.length / 2)

    rerender({ text, ended: true })
    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(result.current.text).toBe(text)
  })

  it.each([
    ['with reduced motion', () => applyMotion(true)],
    ['in a hidden window', () => void vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')]
  ])('gives the whole text at once %s', (_name, hold) => {
    hold()
    const { result, rerender } = even('one two ')
    expect(result.current).toEqual({ text: 'one two ', fresh: [] })

    rerender({ text: 'one two three four' })

    expect(result.current).toEqual({ text: 'one two three four', fresh: [] })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows none of the old text when another takes its place', () => {
    const { result, rerender } = even('one two ')
    for (let i = 0; i < 30; i++) frame()

    rerender({ text: 'new' })
    expect(result.current).toEqual({ text: 'new', fresh: [] })

    rerender({ text: '' })
    expect(result.current.text).toBe('')
  })

  it('leaves no frame scheduled when it unmounts', () => {
    const { unmount } = even('one two three ')
    frame()
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
