import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Ember } from '@app/ui/Ember'
import { fakeCanvas } from '../../../fakeCanvas'

let canvas: ReturnType<typeof fakeCanvas>

const rect = (x: number, y: number, width: number, height: number): DOMRect =>
  ({
    x,
    y,
    left: x,
    top: y,
    width,
    height,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({})
  }) as DOMRect

function Harness({
  roaming = true,
  onAway,
  onClick
}: {
  roaming?: boolean
  onAway: (away: boolean) => void
  onClick?: () => void
}): React.JSX.Element {
  const area = useRef<HTMLDivElement>(null)
  const ground = useRef<HTMLDivElement>(null)
  return (
    <div ref={area} data-testid="area">
      <div ref={ground} data-testid="ground">
        <Ember state="idle" lively onClick={onClick} roam={roaming ? { area, ground, onAway } : undefined} />
      </div>
    </div>
  )
}

const art = (): HTMLElement => screen.getByRole('img')
/** The element that carries the place and tilt. */
const mover = (): HTMLElement => art().parentElement!

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

/** Moves the clock on in frames until `done`; returns how long it took, or fails after `limit` ms. */
function until(done: () => boolean, limit: number): number {
  for (let ms = 0; ms <= limit; ms += 10) {
    if (done()) return ms
    advance(10)
  }
  throw new Error(`not done after ${limit} ms`)
}

function pointer(
  type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel',
  x: number,
  y: number
): void {
  act(() => {
    fireEvent[type](art(), { pointerId: 1, button: 0, clientX: x, clientY: y })
  })
}

/** Mocks where things are: area (0, 0, 800, 600), ground (28, 252, 744, 120), Ember at home (46, 207, 48, 48). */
function layout(): void {
  vi.spyOn(screen.getByTestId('area'), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 800, 600))
  vi.spyOn(screen.getByTestId('ground'), 'getBoundingClientRect').mockReturnValue(rect(28, 252, 744, 120))
  vi.spyOn(mover().parentElement!, 'getBoundingClientRect').mockReturnValue(rect(46, 207, 48, 48))
}

/** Picks Ember up at (100, 300) and moves it by (dx, dy) in steps, then waits for it to settle. */
function pickUp(dx: number, dy: number): void {
  pointer('pointerDown', 100, 300)
  pointer('pointerMove', 100 + dx, 300 + dy)
  advance(400)
}

const emptyPicture = (): boolean =>
  canvas
    .pixels(art() as HTMLCanvasElement)
    .split(',')
    .every((v, i) => i % 4 !== 3 || v === '0')

beforeEach(() => {
  vi.useFakeTimers()
  canvas = fakeCanvas()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('data-motion')
})

function preferReducedMotion(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
}

describe('Ember, dragged', () => {
  it('cheers for a 3 px click and is only dragged from 5 px', () => {
    const onAway = vi.fn()
    const onClick = vi.fn()
    render(<Harness onAway={onAway} onClick={onClick} />)
    layout()

    pointer('pointerDown', 100, 300)
    pointer('pointerMove', 103, 300)
    pointer('pointerUp', 103, 300)
    act(() => {
      fireEvent.click(art())
    })
    expect(art()).toHaveAccessibleName('Ember, success')
    expect(onAway).not.toHaveBeenCalled()
    advance(2500)
    expect(art()).toHaveAccessibleName('Ember, idle')

    pointer('pointerDown', 100, 300)
    pointer('pointerMove', 105, 300)
    expect(onAway).toHaveBeenCalledExactlyOnceWith(true)
    pointer('pointerMove', 130, 300)
    advance(300)
    expect(mover().style.transform).toContain('translate(')
    expect(Number.parseFloat(mover().style.transform.slice('translate('.length))).toBeGreaterThan(20)
    expect(art()).toHaveAccessibleName('Ember, idle')
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('does not cheer a second time for the click after a drag', () => {
    const onClick = vi.fn()
    render(<Harness onAway={vi.fn()} onClick={onClick} />)
    layout()
    pickUp(60, 0)
    pointer('pointerUp', 160, 300)

    act(() => {
      fireEvent.click(art())
    })

    expect(onClick).not.toHaveBeenCalled()
    expect(art()).toHaveAccessibleName('Ember, idle')
  })

  it('lets go at rest 200 px right and 100 up: falls, rides home on a skateboard, then cheers', () => {
    const onAway = vi.fn()
    render(<Harness onAway={onAway} />)
    layout()

    pickUp(200, -100)
    pointer('pointerUp', 300, 200)
    expect(art()).toHaveAccessibleName('Ember, idle')
    // The board is a canvas of its own.
    let boardSeen = false
    until(() => {
      if (document.querySelectorAll('canvas').length > 1) boardSeen = true
      return onAway.mock.calls.length === 2
    }, 6000)

    expect(boardSeen).toBe(true)
    expect(onAway.mock.calls).toEqual([[true], [false]])
    expect(art()).toHaveAccessibleName('Ember, success')
    until(() => mover().style.transform === '', 500)
  })

  it('lets the mouse through on its way home, and takes it again there', () => {
    const onAway = vi.fn()
    render(<Harness onAway={onAway} />)
    layout()
    const lets = (): boolean => getComputedStyle(art()).pointerEvents === 'none'

    pickUp(200, -100)
    expect(lets()).toBe(false)
    pointer('pointerUp', 300, 200)
    advance(100)
    expect(lets()).toBe(true)

    until(() => onAway.mock.calls.length === 2, 6000)
    expect(lets()).toBe(false)
  })

  it('springs home on Esc, swallowing the key, then cheers', () => {
    const heard = vi.fn()
    const onAway = vi.fn()
    render(<Harness onAway={onAway} />)
    layout()
    pickUp(100, -50)
    window.addEventListener('keydown', heard)

    const passed = fireEvent.keyDown(window, { key: 'Escape' })
    window.removeEventListener('keydown', heard)

    expect(passed).toBe(false)
    expect(heard).not.toHaveBeenCalled()
    until(() => mover().style.transform === '', 600)
    advance(100)
    expect(onAway).toHaveBeenLastCalledWith(false)
    expect(art()).toHaveAccessibleName('Ember, success')
  })

  it('goes out in smoke when let go in the title bar, and lights up at home', () => {
    const onAway = vi.fn()
    render(<Harness onAway={onAway} />)
    layout()
    pickUp(200, -280)
    pointer('pointerUp', 300, 20)

    let empty = false
    until(() => {
      empty ||= emptyPicture()
      return onAway.mock.calls.length === 2
    }, 4000)

    expect(empty).toBe(true)
    expect(mover().style.transform).toBe('')
  })

  it('goes straight home and takes the match away when the roam goes while Ember is out', () => {
    const onAway = vi.fn()
    const { rerender } = render(<Harness onAway={onAway} />)
    layout()
    pickUp(200, -280)
    pointer('pointerUp', 300, 20)
    advance(1500)
    expect(emptyPicture()).toBe(true)
    expect(document.querySelectorAll('canvas')).toHaveLength(2)

    rerender(<Harness roaming={false} onAway={onAway} />)
    advance(300)

    expect(emptyPicture()).toBe(false)
    expect(mover().style.transform).toBe('')
    expect(document.querySelectorAll('canvas')).toHaveLength(1)
  })

  it('goes straight home, without a cheer, when the roam is taken away during a trip', () => {
    const onAway = vi.fn()
    const { rerender } = render(<Harness onAway={onAway} />)
    layout()
    pickUp(200, -100)
    pointer('pointerUp', 300, 200)
    advance(300)

    rerender(<Harness roaming={false} onAway={onAway} />)

    until(() => mover().style.transform === '', 300)
    advance(50)
    expect(onAway.mock.calls).toEqual([[true], [false]])
    advance(100)
    expect(art()).toHaveAccessibleName('Ember, idle')
  })

  describe('dropped high above the box', () => {
    const canvases = (): number => document.querySelectorAll('canvas').length

    function dropHigh(onAway: (away: boolean) => void): ReturnType<typeof render> {
      const rendered = render(<Harness onAway={onAway} />)
      layout()
      pickUp(200, -150)
      pointer('pointerUp', 300, 150)
      return rendered
    }

    it('comes down on a parachute that is gone 1.5 s after the cheer starts', () => {
      const onAway = vi.fn()
      dropHigh(onAway)

      until(() => canvases() === 2, 400)
      until(() => onAway.mock.calls.length === 2, 4000)

      expect(art()).toHaveAccessibleName('Ember, success')
      advance(1500)
      expect(canvases()).toBe(1)
    })

    it('takes the parachute away with the trip when the roam goes during it', () => {
      const onAway = vi.fn()
      const { rerender } = dropHigh(onAway)
      advance(800)
      expect(canvases()).toBe(2)

      rerender(<Harness roaming={false} onAway={onAway} />)

      until(() => onAway.mock.calls.length === 2 && canvases() === 1, 300)
      expect(art()).toHaveAccessibleName('Ember, idle')
    })

    it('takes the leftover parachute away when the roam goes right after the trip', () => {
      const onAway = vi.fn()
      const { rerender } = dropHigh(onAway)
      until(() => onAway.mock.calls.length === 2, 4000)
      expect(canvases()).toBe(2)

      rerender(<Harness roaming={false} onAway={onAway} />)

      until(() => canvases() === 1, 200)
    })
  })

  it('goes home when the pointer is cancelled, and ignores a new press during the trip', () => {
    const onAway = vi.fn()
    render(<Harness onAway={onAway} />)
    layout()
    pickUp(150, -30)

    pointer('pointerCancel', 250, 270)
    advance(100)
    pointer('pointerDown', 100, 300)
    pointer('pointerMove', 160, 300)

    expect(onAway.mock.calls).toEqual([[true]])
    until(() => onAway.mock.calls.length === 2, 3000)
    until(() => mover().style.transform === '', 500)
  })

  describe('while the chat gets another width', () => {
    let resized: () => void
    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resized = callback
          }
          observe = (): void => undefined
          disconnect = (): void => undefined
        }
      )
    })
    const x = (): number => Number.parseFloat(mover().style.transform.slice('translate('.length))

    it('stays under the pointer when the chat gets another width', () => {
      render(<Harness onAway={vi.fn()} />)
      layout()
      pickUp(100, -50)
      expect(Math.abs(x() - 100)).toBeLessThanOrEqual(1)

      vi.mocked(mover().parentElement!.getBoundingClientRect).mockReturnValue(rect(158, 207, 48, 48))
      act(() => resized())
      expect(Math.abs(x() - -12)).toBeLessThanOrEqual(1)

      pointer('pointerMove', 210, 250)
      advance(400)
      expect(Math.abs(x() - -2)).toBeLessThanOrEqual(1)
    })

    it('comes home when the chat gets narrower during its trip', () => {
      const onAway = vi.fn()
      render(<Harness onAway={onAway} />)
      layout()
      pickUp(200, -150)
      pointer('pointerUp', 300, 150)
      advance(100)

      vi.mocked(screen.getByTestId('area').getBoundingClientRect).mockReturnValue(rect(224, 0, 300, 600))
      vi.mocked(screen.getByTestId('ground').getBoundingClientRect).mockReturnValue(rect(252, 252, 244, 120))
      vi.mocked(mover().parentElement!.getBoundingClientRect).mockReturnValue(rect(270, 207, 48, 48))
      act(() => resized())

      until(() => onAway.mock.calls.length === 2, 10_000)
      expect(onAway).toHaveBeenLastCalledWith(false)
      until(() => mover().style.transform === '', 500)
    })
  })

  it('moves nothing without a roam', () => {
    const onAway = vi.fn()
    render(<Harness roaming={false} onAway={onAway} />)
    layout()

    pickUp(200, -100)

    expect(mover().style.transform).toBe('')
    expect(onAway).not.toHaveBeenCalled()
  })

  describe('with reduced motion', () => {
    it('cannot be dragged, but still cheers for a click', () => {
      preferReducedMotion()
      const onAway = vi.fn()
      render(<Harness onAway={onAway} />)
      layout()

      pointer('pointerDown', 100, 300)
      pointer('pointerMove', 130, 280)
      advance(16)
      expect(mover().style.transform).toBe('')
      expect(art().style.cursor).toBe('')
      pointer('pointerUp', 130, 280)
      expect(onAway).not.toHaveBeenCalled()

      fireEvent.click(art())
      expect(art()).toHaveAccessibleName('Ember, success')
    })

    it('is home at once when motion goes off while it is held, and can be dragged once it is back on', async () => {
      const onAway = vi.fn()
      render(<Harness onAway={onAway} />)
      layout()
      pickUp(200, -100)

      await act(async () => document.documentElement.setAttribute('data-motion', 'reduce'))
      expect(mover().style.transform).toBe('')
      expect(onAway.mock.calls).toEqual([[true], [false]])

      await act(async () => document.documentElement.setAttribute('data-motion', 'full'))
      pickUp(200, -100)
      expect(onAway.mock.calls).toEqual([[true], [false], [true]])
    })
  })
})
