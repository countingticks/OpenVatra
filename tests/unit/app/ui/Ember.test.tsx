import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRef } from 'react'
import { Ember, type EmberHandle } from '@app/ui/Ember'
import { createParticles } from '@app/ui/mascot/effects'
import { FloatingPanelProvider, type FloatingPanel } from '@app/ui/floatingPanel'
import { fakeCanvas } from '../../fakeCanvas'

let canvas: ReturnType<typeof fakeCanvas>

// The drawn pixels, so tests can tell whether the frame changed.
const canvasOf = (element: HTMLElement): HTMLCanvasElement =>
  element instanceof HTMLCanvasElement ? element : element.querySelector('canvas')!
const shown = (element: HTMLElement): string => canvas.pixels(canvasOf(element))
const pixels = (): string => shown(screen.getByRole('img'))

/** Moves the fake clock forward and lets React apply the resulting updates. */
function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

function preferReducedMotion(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
}

beforeEach(() => {
  vi.useFakeTimers()
  canvas = fakeCanvas()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-motion')
  vi.restoreAllMocks()
})

describe('Ember, lively', () => {
  const sleeping = (): boolean => screen.queryByRole('img', { name: 'Ember, sleeping' }) !== null
  const mouse = (x: number): void => {
    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: 5 }))
    })
  }

  it('falls asleep after 45 s idle, and a mouse move wakes it', () => {
    render(<Ember state="idle" lively />)

    advance(44_900)
    expect(sleeping()).toBe(false)
    advance(200)
    expect(screen.getByRole('img', { name: 'Ember, sleeping' })).toBeInTheDocument()

    // The first move only says where the mouse rests.
    mouse(10)
    expect(sleeping()).toBe(true)

    mouse(20)
    expect(screen.getByRole('img', { name: 'Ember, idle' })).toBeInTheDocument()
  })

  it('counts the 45 s from the last key', () => {
    render(<Ember state="idle" lively />)
    advance(40_000)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    })
    advance(44_900)
    expect(sleeping()).toBe(false)
    advance(200)

    expect(sleeping()).toBe(true)
  })

  it('does not sleep while thinking', () => {
    render(<Ember state="thinking" lively />)

    advance(60_000)

    expect(screen.getByRole('img', { name: 'Ember, thinking' })).toBeInTheDocument()
  })

  it('does not sleep with reduced motion', () => {
    preferReducedMotion()
    render(<Ember state="idle" lively />)

    advance(60_000)

    expect(sleeping()).toBe(false)
  })

  it('does not sleep without lively', () => {
    render(<Ember state="idle" />)

    advance(60_000)

    expect(sleeping()).toBe(false)
  })

  it('leaves no timer behind when it goes', () => {
    const { unmount } = render(<Ember state="idle" lively />)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('Ember', () => {
  it('cheers when asked through its ref, then is idle again 2 s later', () => {
    const ref = createRef<EmberHandle>()
    render(<Ember ref={ref} state="idle" />)

    act(() => ref.current?.cheer())
    expect(screen.getByRole('img', { name: 'Ember, success' })).toBeInTheDocument()

    advance(2000)
    expect(screen.getByRole('img', { name: 'Ember, idle' })).toBeInTheDocument()
  })

  it('is an image named after its state', () => {
    render(<Ember state="idle" />)

    expect(screen.getByRole('img', { name: 'Ember, idle' })).toBeInTheDocument()
  })

  it('draws crisp 16×16 pixel art at a whole-number scale', () => {
    render(<Ember state="idle" scale={3} />)
    const art = screen.getByRole('img')

    expect(art).toBeInstanceOf(HTMLCanvasElement)
    expect(art).toHaveAttribute('width', '16')
    expect(art).toHaveAttribute('height', '16')
    expect(art).toHaveStyle({ width: '48px', height: '48px', imageRendering: 'pixelated' })
    expect(pixels()).not.toBe('')
  })

  it('moves to the next frame every 100 ms', () => {
    render(<Ember state="idle" />)
    const art = screen.getByRole('img')
    const first = pixels()
    const drawn = canvas.draws(art as HTMLCanvasElement)

    advance(99)
    expect(canvas.draws(art as HTMLCanvasElement)).toBe(drawn)
    expect(pixels()).toBe(first)

    // idle's first frames differ, so a tick must change the drawing.
    advance(151)
    expect(pixels()).not.toBe(first)
  })

  it('loops idle forever: the picture after 7.2 s of ticks is the one after 14.4 s', () => {
    // Pin the random blink to 10 s, so it can't land on the moment being compared.
    vi.spyOn(Math, 'random').mockReturnValue(0.9999)
    render(<Ember state="idle" />)
    advance(7200)
    const first = pixels()

    advance(7200)

    expect(pixels()).toBe(first)
    expect(screen.getByRole('img')).toHaveAccessibleName('Ember, idle')
  })

  it('plays success once (2 s), then hands over to idle', () => {
    render(<Ember state="success" />)

    advance(1900)
    expect(screen.getByRole('img')).toHaveAccessibleName('Ember, success')

    advance(100)
    expect(screen.getByRole('img')).toHaveAccessibleName('Ember, idle')
  })

  it('keeps an error looping after its intro instead of ending', () => {
    render(<Ember state="error" />)

    advance(30_000)

    expect(screen.getByRole('img')).toHaveAccessibleName('Ember, error')
  })

  it('restarts when the parent gives it a new state', () => {
    const { rerender } = render(<Ember state="idle" />)
    advance(500)

    rerender(<Ember state="thinking" />)

    expect(screen.getByRole('img')).toHaveAccessibleName('Ember, thinking')
  })

  it('stops its timer when removed', () => {
    const { unmount } = render(<Ember state="idle" />)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('blinks at a random moment 6–10 s in, not on a fixed beat', () => {
    // Two Embers, same clock: one told to blink as early as allowed (6 s), one as late (10 s).
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const early = render(<Ember state="idle" />).container
    vi.spyOn(Math, 'random').mockReturnValue(0.9999)
    const late = render(<Ember state="idle" />).container

    advance(5900)
    expect(shown(early)).toBe(shown(late))

    advance(200)
    expect(shown(early)).not.toBe(shown(late))

    // After its three blink frames, the early one has its eyes open again: both match.
    advance(900)
    expect(shown(early)).toBe(shown(late))
  })

  it('draws at most about 60 times a second on a faster screen', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 4)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    const { unmount } = render(<Ember state="idle" />)
    const art = screen.getByRole('img') as HTMLCanvasElement
    advance(100)
    const before = canvas.draws(art)

    advance(100)

    const drawn = canvas.draws(art) - before
    expect(drawn).toBeGreaterThan(0)
    expect(drawn).toBeLessThanOrEqual(7)
    // Unmount while the stubbed frame functions are still in place.
    unmount()
  })

  describe('while the window is hidden', () => {
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }
    afterEach(() => {
      Reflect.deleteProperty(document, 'hidden')
    })

    it('neither ticks nor draws, and goes on when it is shown again', () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      render(<Ember state="idle" />)
      const art = screen.getByRole('img') as HTMLCanvasElement
      const first = pixels()
      const drawn = canvas.draws(art)

      advance(2000)
      expect(canvas.draws(art)).toBe(drawn)
      expect(pixels()).toBe(first)
      expect(vi.getTimerCount()).toBe(0)

      setHidden(false)
      advance(300)
      expect(pixels()).not.toBe(first)
    })

    it('stops when it gets hidden while animating, and goes on when shown again', () => {
      render(<Ember state="idle" />)
      const art = screen.getByRole('img') as HTMLCanvasElement
      advance(300)

      setHidden(true)
      const drawn = canvas.draws(art)
      const frozen = pixels()
      advance(2000)
      expect(canvas.draws(art)).toBe(drawn)
      expect(pixels()).toBe(frozen)
      expect(vi.getTimerCount()).toBe(0)

      setHidden(false)
      advance(300)
      expect(pixels()).not.toBe(frozen)
    })

    it('still changes its label when the state changes', () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      const { rerender } = render(<Ember state="idle" />)

      rerender(<Ember state="thinking" />)

      expect(screen.getByRole('img')).toHaveAccessibleName('Ember, thinking')
    })
  })

  describe('loading', () => {
    it('says how far along it is', () => {
      render(<Ember state="loading" progress={0.4} />)

      expect(screen.getByRole('img')).toHaveAccessibleName('Ember, loading 40%')
    })

    it('keeps playing when progress moves on, instead of starting over', () => {
      const { rerender } = render(<Ember state="loading" progress={0.4} />)
      advance(300)
      const before = pixels()

      rerender(<Ember state="loading" progress={0.4} />)
      expect(pixels()).toBe(before)

      rerender(<Ember state="loading" progress={0.5} />)
      expect(screen.getByRole('img')).toHaveAccessibleName('Ember, loading 50%')
    })

    it('lights more of the line as progress grows', () => {
      const { container: low } = render(<Ember state="loading" progress={0.1} />)
      const { container: high } = render(<Ember state="loading" progress={0.9} />)

      expect(shown(low)).not.toBe(shown(high))
    })

    it('bursts at 100%, then settles into idle', () => {
      render(<Ember state="loading" progress={1} />)
      expect(screen.getByRole('img')).toHaveAccessibleName('Ember, ready')

      advance(400)

      expect(screen.getByRole('img')).toHaveAccessibleName('Ember, idle')
    })
  })

  describe('Settings → Animations (the app decision on <html data-motion>)', () => {
    it('Off holds Ember still even when Windows allows motion', () => {
      document.documentElement.setAttribute('data-motion', 'reduce')
      render(<Ember state="idle" />)
      const first = pixels()

      advance(5000)

      expect(pixels()).toBe(first)
    })

    it('On animates even when Windows asks for less motion', () => {
      preferReducedMotion()
      document.documentElement.setAttribute('data-motion', 'full')
      render(<Ember state="idle" />)
      const first = pixels()

      advance(200)

      expect(pixels()).not.toBe(first)
    })

    it('reacts at once when the setting changes', async () => {
      render(<Ember state="idle" />)
      const first = pixels()

      // The page's MutationObserver tells the component in a microtask, so wait for it before the clock moves.
      await act(async () => document.documentElement.setAttribute('data-motion', 'reduce'))
      advance(5000)

      expect(pixels()).toBe(first)
    })
  })

  describe('with reduced motion', () => {
    beforeEach(preferReducedMotion)

    it('still shows loading progress: it is information, not motion', () => {
      const { container: low } = render(<Ember state="loading" progress={0.1} />)
      const { container: high } = render(<Ember state="loading" progress={0.9} />)

      expect(shown(low)).not.toBe(shown(high))
    })

    it('keeps no timer running while idle', () => {
      render(<Ember state="idle" />)

      expect(vi.getTimerCount()).toBe(0)
    })

    it('never blinks', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      render(<Ember state="idle" />)
      const first = pixels()

      advance(6000)

      expect(pixels()).toBe(first)
    })

    it('holds its first frame', () => {
      render(<Ember state="idle" />)
      const first = pixels()

      advance(5000)

      expect(pixels()).toBe(first)
    })

    it('still hands a one-shot over when it would have ended', () => {
      render(<Ember state="success" />)

      advance(2000)

      expect(screen.getByRole('img')).toHaveAccessibleName('Ember, idle')
    })
  })
})

describe('Ember, clicked', () => {
  const art = (): HTMLElement => screen.getByRole('img')
  const click = (): boolean => fireEvent.click(art())
  const transform = (): string => art().style.transform

  it('crouches and hops, then stands still again', () => {
    render(<Ember state="idle" lively />)

    click()
    expect(art()).toHaveAccessibleName('Ember, success')
    advance(300)
    expect(transform()).toContain('translateY')

    advance(1000)
    expect(transform()).toBe('')
  })

  it('ignores a second click while it hops', () => {
    const onClick = vi.fn()
    render(<Ember state="idle" lively onClick={onClick} />)

    click()
    advance(300)
    click()

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('does nothing while it thinks', () => {
    const onClick = vi.fn()
    render(<Ember state="thinking" lively onClick={onClick} />)

    click()
    advance(300)

    expect(onClick).not.toHaveBeenCalled()
    expect(art()).toHaveAccessibleName('Ember, thinking')
    expect(transform()).toBe('')
  })

  it('tells its parent about a click on a failed Ember', () => {
    const onClick = vi.fn()
    render(<Ember state="error" lively onClick={onClick} />)

    click()

    expect(onClick).toHaveBeenCalledTimes(1)
    expect(art()).toHaveAccessibleName('Ember, success')
  })

  it('keeps the focus where it is: the mouse going down on it is prevented', () => {
    render(<Ember state="idle" lively />)

    expect(fireEvent.mouseDown(art())).toBe(false)
  })

  it('does nothing when it is not lively', () => {
    const onClick = vi.fn()
    render(<Ember state="idle" onClick={onClick} />)

    click()

    expect(onClick).not.toHaveBeenCalled()
    expect(art()).toHaveAccessibleName('Ember, idle')
  })

  it('only makes the happy face with reduced motion: no hop', () => {
    preferReducedMotion()
    render(<Ember state="idle" lively />)

    click()
    advance(300)

    expect(art()).toHaveAccessibleName('Ember, success')
    expect(transform()).toBe('')
  })
})

describe('Ember, hops on a fast screen', () => {
  it('moves the hop on every frame, while its own picture is drawn at most 60 times a second', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 4)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    const { unmount } = render(<Ember state="idle" lively />)
    const art = screen.getByRole('img') as HTMLCanvasElement
    fireEvent.click(art)
    advance(150)
    const before = canvas.draws(art)

    const seen: string[] = []
    for (let i = 0; i < 25; i++) {
      advance(4)
      seen.push(art.style.transform)
    }

    // 4 ms frames: every one of them moves the hop (the transform differs from the frame before).
    expect(seen.filter((value, i) => i > 0 && value !== seen[i - 1]).length).toBeGreaterThanOrEqual(23)
    expect(canvas.draws(art) - before).toBeLessThanOrEqual(7)
    unmount()
  })
})

describe('Ember, over a layer', () => {
  function setup(state: 'idle' | 'thinking'): {
    layer: HTMLCanvasElement
    art: HTMLElement
    calls(): number
  } {
    const particles = createParticles()
    const ref = createRef<HTMLCanvasElement>()
    render(
      <>
        <canvas ref={ref} data-testid="layer" />
        <Ember state={state} lively layer={{ particles, canvas: ref }} />
      </>
    )
    const layer = screen.getByTestId('layer') as HTMLCanvasElement
    const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext)
    const calls = (): number => getContext.mock.contexts.filter((context) => context === layer).length
    return { layer, art: screen.getByRole('img'), calls }
  }

  it('leaves the layer alone while nothing moves', () => {
    const { layer, calls } = setup('thinking')
    const [width, height, asked] = [layer.width, layer.height, calls()]

    advance(1000)

    expect([layer.width, layer.height, calls()]).toEqual([width, height, asked])
  })

  it('paints the dust, then clears the layer once when the last particle is gone', () => {
    const { layer, art } = setup('idle')
    const context = layer.getContext('2d')!
    const fill = vi.spyOn(context, 'fillRect')
    const clear = vi.spyOn(context, 'clearRect')

    fireEvent.click(art)
    advance(3000)

    expect(fill).toHaveBeenCalled()
    const lastFill = Math.max(...fill.mock.invocationCallOrder)
    expect(clear.mock.invocationCallOrder.filter((order) => order > lastFill)).toHaveLength(1)
    const settled = clear.mock.calls.length
    advance(1000)
    expect(clear.mock.calls.length).toBe(settled)
  })

  it('keeps playing its own picture while dust is still flying', () => {
    const particles = createParticles()
    particles.emit({ x: 0, y: 0, life: 60 })
    const ref = createRef<HTMLCanvasElement>()
    render(
      <>
        <canvas ref={ref} />
        <Ember state="thinking" layer={{ particles, canvas: ref }} />
      </>
    )
    const art = screen.getByRole('img') as HTMLCanvasElement
    const before = canvas.draws(art)

    advance(1000)

    expect(particles.count).toBe(1)
    expect(canvas.draws(art)).toBeGreaterThan(before)
  })
})

describe('Ember, with the sidebar floating over it', () => {
  const art = (): HTMLElement => screen.getByRole('img')
  /** How far Ember is moved along, in px (the first number of its translate). */
  const pushed = (): number => {
    const transform = art().parentElement!.style.transform
    return transform.startsWith('translate(') ? Number.parseFloat(transform.slice('translate('.length)) : 0
  }
  // jsdom's rects are 0, so at scale 3 an edge at 224 pushes it to 224 + 6 - 9 = 221.
  const panel = (phase: FloatingPanel['phase'], edge = 224): FloatingPanel => ({ phase, edge: () => edge })
  const under = (
    value: FloatingPanel,
    props: Partial<React.ComponentProps<typeof Ember>> = {}
  ): React.JSX.Element => (
    <FloatingPanelProvider value={value}>
      <Ember state="idle" scale={3} lively {...props} />
    </FloatingPanelProvider>
  )

  it('is shoved along when the panel floats, and hops home when it goes', () => {
    const floating = panel('floating')
    const gone = panel(null)
    const { rerender } = render(under(floating))

    // 221 where the panel's edge ends, then the skid takes it a little further.
    advance(700)
    expect(pushed()).toBeGreaterThanOrEqual(221)

    rerender(under(gone))
    advance(2000)
    expect(art().parentElement!.style.transform).toBe('')
  })

  it('is out of the way from the first frame, as the panel is there at once, and skids on from there', () => {
    render(under(panel('floating')))

    advance(20)
    expect(pushed()).toBeGreaterThanOrEqual(221)
    const first = pushed()

    advance(400)
    expect(pushed()).toBeGreaterThan(first)
  })

  it('does nothing when it is clicked away from home', () => {
    const onClick = vi.fn()
    render(under(panel('floating'), { onClick }))
    advance(700)

    fireEvent.click(art())

    expect(onClick).not.toHaveBeenCalled()
    expect(art()).toHaveAccessibleName('Ember, idle')
  })

  it('is pushed while it thinks and keeps its state', () => {
    render(under(panel('floating'), { state: 'thinking' }))

    advance(700)

    expect(pushed()).toBeGreaterThanOrEqual(221)
    expect(art()).toHaveAccessibleName('Ember, thinking')
  })

  it('is not moved unless it is lively', () => {
    render(under(panel('floating'), { lively: false }))

    advance(700)

    expect(pushed()).toBe(0)
  })

  it('is not moved when the panel does not reach it', () => {
    render(under(panel('floating', -300)))

    advance(700)

    expect(pushed()).toBe(0)
  })

  it('is moved at once with reduced motion, and back at once', () => {
    preferReducedMotion()
    const { rerender } = render(under(panel('floating')))
    expect(pushed()).toBe(221)

    rerender(under(panel(null)))

    expect(pushed()).toBe(0)
  })

  describe('in a chat whose width changes', () => {
    /** The left of Ember's home in the window; it moves with the message box. */
    let home = 0
    const renderAt = (left: number, value: FloatingPanel): ReturnType<typeof render> => {
      home = left
      const rendered = render(under(panel(null)))
      const element = art().parentElement!.parentElement!
      vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => ({ left: home, top: 0 }) as DOMRect)
      rendered.rerender(under(value))
      return rendered
    }

    it.each([
      ['as it is pushed', 50],
      ['pushed aside', 700]
    ])('is in its new place at once when the sidebar is pinned, %s', (_, after) => {
      const { rerender } = renderAt(46, panel('floating'))
      advance(after)
      expect(pushed()).toBeGreaterThan(0)

      home = 270
      rerender(under(panel('docked')))
      expect(art().parentElement!.style.transform).toBe('')

      advance(700)
      expect(art().parentElement!.style.transform).toBe('')
    })

    // 700 ms: pushed aside. 1500 ms after the sidebar went: home, with the dust of its hops still in the air.
    it.each([
      ['pushed aside', 0],
      ['home again', 1500]
    ])('leaves no dust behind when the message box moves away, %s', (_, sinceGone) => {
      const layer = { particles: createParticles(), canvas: createRef<HTMLCanvasElement>() }
      home = 46
      const { rerender } = render(under(panel(null), { layer }))
      const element = art().parentElement!.parentElement!
      vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => ({ left: home, top: 0 }) as DOMRect)
      rerender(under(panel('floating'), { layer }))
      advance(sinceGone > 0 ? 700 : 100)
      if (sinceGone > 0) {
        rerender(under(panel(null), { layer }))
        advance(sinceGone)
        expect(pushed()).toBe(0)
      }
      expect(layer.particles.count).toBeGreaterThan(0)

      home = 270
      rerender(under(panel('docked'), { layer }))
      advance(16)

      expect(layer.particles.count).toBe(0)
    })

    it('is in its new place at once when the sidebar is opened on its way home', () => {
      const { rerender } = renderAt(46, panel('floating'))
      advance(700)
      rerender(under(panel(null)))
      advance(300)
      expect(pushed()).toBeGreaterThan(0)

      home = 270
      rerender(under(panel('docked')))

      expect(art().parentElement!.style.transform).toBe('')
    })

    it("starts no push when only the chat's width changes", () => {
      const { rerender } = renderAt(270, panel(null))

      home = 46
      rerender(under(panel(null)))
      advance(700)

      expect(art().parentElement!.style.transform).toBe('')
    })
  })

  it('is pushed on from where it is when the panel floats again on its way back', () => {
    const floating = panel('floating')
    const { rerender } = render(under(floating))
    advance(700)
    rerender(under(panel(null)))
    advance(300)
    expect(pushed()).toBeLessThan(221)

    rerender(under(floating))
    advance(700)

    expect(pushed()).toBeGreaterThanOrEqual(221)
  })
})
