import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLightSlide } from '@app/shell/useLightSlide'

/** Where each block is in a view of 100 to 500: "far" ones are more than half its height away. */
const places: Record<string, [top: number, bottom: number]> = {
  view: [100, 500],
  above: [-900, -300],
  answer: [-250, 2000],
  near: [510, 650],
  below: [800, 2000]
}

function Page({ place, still = false }: { place: string; still?: boolean }): React.JSX.Element {
  const row = useRef<HTMLDivElement>(null)
  useLightSlide(row, place, still)
  return (
    <div ref={row}>
      <div role="log" data-testid="view">
        <div data-testid="above">
          <button>Copy</button>
        </div>
        <div data-testid="answer">
          <p data-testid="near" />
          <p data-testid="below" />
        </div>
      </div>
    </div>
  )
}

const held = (): string[] =>
  Object.keys(places).filter((name) => screen.getByTestId(name).style.contentVisibility === 'hidden')

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const [top, bottom] = places[this.dataset.testid ?? ''] ?? [0, 0]
    return new DOMRect(0, top, 600, bottom - top)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useLightSlide', () => {
  it('while a slide runs, holds what is far out of view at its height', () => {
    const { rerender } = render(<Page place="open" />)
    expect(held()).toEqual([])

    rerender(<Page place="closed" />)
    expect(held()).toEqual(['above', 'below'])
    expect(screen.getByTestId('above').style.containIntrinsicHeight).toBe('auto 600px')

    act(() => vi.advanceTimersByTime(300))
    expect(held()).toEqual([])
    expect(screen.getByTestId('above').style.containIntrinsicHeight).toBe('')
  })

  it('another slide halfway holds it until that one ends', () => {
    const { rerender } = render(<Page place="open" />)
    rerender(<Page place="closed" />)
    act(() => vi.advanceTimersByTime(150))
    rerender(<Page place="open" />)

    act(() => vi.advanceTimersByTime(150))
    expect(held()).toEqual(['above', 'below'])
    act(() => vi.advanceTimersByTime(150))
    expect(held()).toEqual([])
  })

  it('leaves alone what has the focus', () => {
    const { rerender } = render(<Page place="open" />)
    screen.getByRole('button', { name: 'Copy' }).focus()
    rerender(<Page place="closed" />)
    expect(held()).toEqual(['below'])
  })

  it('holds nothing without a slide or without motion', () => {
    const { rerender } = render(<Page place="open" />)
    rerender(<Page place="open" />)
    expect(held()).toEqual([])
    rerender(<Page place="closed" still />)
    expect(held()).toEqual([])
  })
})
