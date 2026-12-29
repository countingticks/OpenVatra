import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OverlayScroll } from '@app/ui/OverlayScroll'
import { layoutRoom } from '../features/models/layoutRoom'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1000)
  // Base UI measures nothing while the width is 0.
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(100)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup(room = 100): { root: HTMLElement; log: HTMLElement } {
  // Before, for the observer; after, for what it reports.
  layoutRoom(room)
  const ref = createRef<HTMLDivElement>()
  const { container } = render(
    <OverlayScroll
      viewport={{ ref, role: 'log', 'aria-label': 'Conversation' }}
      overlay={<button>Over</button>}
    >
      <p>Hello</p>
    </OverlayScroll>
  )
  const log = screen.getByRole('log', { name: 'Conversation' })
  expect(ref.current).toBe(log)
  layoutRoom(room)
  return { root: container.firstElementChild as HTMLElement, log }
}

/** The scrollbar is there only while the content doesn't fit; nothing names it, it's hidden from screen readers. */
const bar = (root: HTMLElement): HTMLElement | null =>
  root.querySelector<HTMLElement>('[data-orientation="vertical"]')
const visible = (root: HTMLElement): boolean => bar(root)!.hasAttribute('data-visible')

describe('OverlayScroll', () => {
  it('renders its children in the viewport and the overlay outside it', () => {
    const { log } = setup()
    expect(log).toContainElement(screen.getByText('Hello'))
    expect(log).not.toContainElement(screen.getByRole('button', { name: 'Over' }))
  })

  it('does not make its root a bare group, which would trigger every group-hover row inside it', () => {
    const { root } = setup()
    expect(root.classList.contains('group')).toBe(false)
  })

  it('shows while scrolling and 600 ms after the last scroll', () => {
    const { root, log } = setup()
    fireEvent.scroll(log)
    expect(visible(root)).toBe(true)
    act(() => vi.advanceTimersByTime(400))
    fireEvent.scroll(log)
    act(() => vi.advanceTimersByTime(599))
    expect(visible(root)).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect(visible(root)).toBe(false)
  })

  it('shows while hovered and 600 ms after the pointer leaves', () => {
    const { root } = setup()
    fireEvent.pointerEnter(root)
    act(() => vi.advanceTimersByTime(5000))
    expect(visible(root)).toBe(true)
    fireEvent.pointerLeave(root)
    act(() => vi.advanceTimersByTime(599))
    expect(visible(root)).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect(visible(root)).toBe(false)
  })

  it('marks only the scrollbar, not what holds the text', () => {
    const { root } = setup()
    fireEvent.pointerEnter(root)

    expect(visible(root)).toBe(true)
    expect(document.querySelectorAll('[data-visible]')).toHaveLength(1)
    expect(screen.getByText('Hello').closest('[data-visible]')).toBeNull()
  })

  it('a scrollbar that comes while the pointer is over the area shows at once', () => {
    const { root } = setup(2000)
    fireEvent.pointerEnter(root)
    expect(bar(root)).toBeNull()

    layoutRoom(100)

    expect(visible(root)).toBe(true)
  })
})
