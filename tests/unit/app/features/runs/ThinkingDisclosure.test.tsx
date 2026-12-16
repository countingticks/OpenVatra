import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThinkingDisclosure } from '@app/features/runs/ThinkingDisclosure'
import { applyMotion } from '@app/ui/motion'
import { endFakeFrames } from '../../../endFakeFrames'

const section = (): HTMLElement =>
  document.getElementById(screen.getByRole('button').getAttribute('aria-controls')!)!
const freshTexts = (): string[] =>
  [...document.querySelectorAll('[data-fresh]')].map((node) => node.textContent ?? '')

const frame = (): void => {
  act(() => {
    vi.advanceTimersToNextFrame()
  })
}

const open = (): void => {
  fireEvent.click(screen.getByRole('button'))
}

const view = (reasoning: string, live = true): React.JSX.Element => (
  <ThinkingDisclosure label="Thinking…" reasoning={reasoning} live={live} />
)

describe('ThinkingDisclosure', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    applyMotion(false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    endFakeFrames()
  })

  it('shows what is there at once when opened live, and lets what it gains fade in word by word', () => {
    const { rerender } = render(view('one two '))
    open()
    expect(section().textContent).toBe('one two ')
    expect(freshTexts()).toEqual([])

    rerender(view('one two three four '))
    frame()
    expect(section().textContent).toBe('one two three ')
    expect(freshTexts()).toEqual(['three '])

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(section().textContent).toBe('one two three four ')
  })

  it('runs no frame while closed', () => {
    const { rerender } = render(view('one two '))
    rerender(view('one two three four '))

    expect(vi.getTimerCount()).toBe(0)
  })

  it('opens again with the whole text and nothing fresh', () => {
    const { rerender } = render(view('one two '))
    open()
    rerender(view('one two three four five six '))
    frame()
    open()
    open()

    expect(section().textContent).toBe('one two three four five six ')
    expect(freshTexts()).toEqual([])
  })

  it('lets what is left out within 300 ms when the thinking ends', () => {
    const text = 'some words '.repeat(15) + 'end'
    const { rerender } = render(view('one '))
    open()
    rerender(view(text))
    frame()
    expect(section().textContent!.length).toBeLessThan(text.length / 2)

    rerender(view(text, false))
    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(section().textContent).toBe(text)
  })

  it('shows grown text in the same render, nothing fresh, with reduced motion', () => {
    applyMotion(true)
    const { rerender } = render(view('one two '))
    open()

    rerender(view('one two three four '))

    expect(section().textContent).toBe('one two three four ')
    expect(freshTexts()).toEqual([])
  })

  it('keeps a line break', () => {
    render(view('one\ntwo', false))
    open()

    expect(section().textContent).toBe('one\ntwo')
  })
})
