// Ember's hops and dust on the page: puts a body's squash and lift on Ember's canvas, and the particles on the canvas
// over the chat. The motions themselves are plain functions (cheer.ts); this is the part that touches the DOM.
import { createBody, createRunner } from './body'
import { cheer } from './cheer'
import { createEffects, type Particles } from './effects'
import { mascotSize } from './animation'

/** The squash fades by this time constant (ms) once no motion holds it. */
const squashTime = 85
/** Below this much squash, Ember is drawn upright. */
const squashRest = 0.002
/** The canvas pivots near its feet, so a squash keeps them on the ground. */
export const pivot = 0.94

export interface Hops {
  /** Starts the cheer; refused (false) while a motion runs. */
  cheer(): boolean
  readonly busy: boolean
  /** Moves the hops and dust on by `ms`; true while they need more frames. */
  step(ms: number): boolean
  /** Body at rest, nothing flying. */
  rest(): void
}

export function createHops(options: {
  /** Ember's own canvas, the one that gets the transform. */
  element: HTMLCanvasElement
  /** The canvas the particles are drawn on, if any. */
  layer(): HTMLCanvasElement | null | undefined
  particles: Particles
  /** One sprite pixel in px. */
  unit(): number
}): Hops {
  const { element, layer, particles, unit } = options
  const body = createBody()
  const runner = createRunner()
  // What the canvas wears now, so `home` can work back to where it stands at rest.
  let worn = { lift: 0, sx: 1, sy: 1 }
  let painted = false
  let transformed = false

  const effects = createEffects({
    particles,
    body,
    unit,
    home() {
      const over = layer()
      if (!over) return { x: 0, y: 0 }
      const here = element.getBoundingClientRect()
      const there = over.getBoundingClientRect()
      const size = mascotSize * unit()
      return {
        x: here.left + here.width / 2 - size / 2 - there.left,
        y: here.top - size * pivot * (1 - worn.sy) + worn.lift - there.top
      }
    }
  })

  function wear(): void {
    if (body.lift === 0 && Math.abs(body.squash) < squashRest) {
      if (transformed) element.style.transform = ''
      transformed = false
      worn = { lift: 0, sx: 1, sy: 1 }
      return
    }
    transformed = true
    const sx = 1 - 0.6 * body.squash
    const sy = 1 + body.squash
    element.style.transform = `translateY(${(-body.lift).toFixed(2)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
    worn = { lift: body.lift, sx, sy }
  }

  /** Sizes the layer's canvas to what it shows (which clears it) and paints the particles on it. */
  function paint(over: HTMLCanvasElement): void {
    if (particles.count === 0) {
      // The one clear after the last particle is gone.
      if (painted) over.getContext('2d')?.clearRect(0, 0, over.width, over.height)
      painted = false
      return
    }
    const ratio = window.devicePixelRatio || 1
    const width = Math.round(over.clientWidth * ratio)
    const height = Math.round(over.clientHeight * ratio)
    if (over.width !== width) over.width = width
    if (over.height !== height) over.height = height
    const context = over.getContext('2d')
    if (!context) return
    particles.draw(context, width, height, ratio)
    painted = true
  }

  return {
    get busy() {
      return runner.busy
    },
    cheer() {
      return runner.run(cheer(body, effects, unit()))
    },
    step(ms) {
      runner.step(ms)
      if (!runner.busy) {
        body.lift = 0
        body.squash *= Math.exp(-ms / squashTime)
        if (Math.abs(body.squash) < squashRest) body.squash = 0
      }
      wear()
      particles.step(ms)
      if (particles.count > 0 || painted) {
        const over = layer()
        if (over) paint(over)
      }
      return runner.busy || body.lift !== 0 || body.squash !== 0 || particles.count > 0
    },
    rest() {
      runner.stop()
      body.lift = 0
      body.squash = 0
      particles.clear()
      wear()
      const over = layer()
      if (painted) over?.getContext('2d')?.clearRect(0, 0, over.width, over.height)
      painted = false
    }
  }
}
