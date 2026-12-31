// Ember's hops, trips and dust on the page: puts a body's squash and lift on Ember's canvas, its place and tilt on the
// element around it, and the particles on the canvas over the chat. The motions themselves are plain functions
// (cheer.ts, waysHome.ts); this is the part that touches the DOM.
import { createBody, createRunner, fadeSquash, follow, squashRest, type Body, type Motion } from './body'
import { cheer } from './cheer'
import { createEffects, type Effects, type Particles } from './effects'
import { createGearView } from './gearView'
import { createGears, type Gears } from './gears'
/** The canvas pivots near its feet, so a squash keeps them on the ground. */
export const pivot = 0.94

export interface Hops {
  /** What the motions move; the player reads its face from here. */
  readonly body: Body
  readonly effects: Effects
  /** The gadgets Ember wears or left behind. */
  readonly gears: Gears
  /** Starts the cheer; refused (false) while a motion runs. */
  cheer(): boolean
  /** Starts any motion; refused (false) while another runs. */
  run(motion: Motion): boolean
  /** Ends the running motion where it is. */
  cancel(): void
  /** Held by the pointer: `shown` is where the body is, at once. */
  held: boolean
  /** From picking it up until it is home: it doesn't sleep, and leaves trails. */
  away: boolean
  readonly busy: boolean
  /** Moves the hops and dust on by `ms`; true while they need more frames. */
  step(ms: number): boolean
  /** Body at rest, nothing flying. */
  rest(): void
}

export function createHops(options: {
  /** Ember's own canvas, the one that gets the squash and lift. */
  element: HTMLCanvasElement
  /** The element around the canvas: it gets the place and tilt. */
  mover: HTMLElement
  /** The element around that, which never moves: Ember's home. */
  home: HTMLElement
  /** The canvas the particles are drawn on, if any. */
  layer(): HTMLCanvasElement | null | undefined
  particles: Particles
  /** One sprite pixel in px. */
  unit(): number
}): Hops {
  const { element, mover, layer, particles, unit } = options
  const body = createBody()
  const runner = createRunner()
  let painted = false
  let transformed = false
  let moved = false
  let held = false
  let away = false
  // Where home was on screen at the last step with particles in the air.
  let homeWas: number | null = null

  const effects = createEffects({
    particles,
    body,
    unit,
    home() {
      const over = layer()
      if (!over) return { x: 0, y: 0 }
      const here = options.home.getBoundingClientRect()
      const there = over.getBoundingClientRect()
      return { x: here.left - there.left, y: here.top - there.top }
    }
  })

  const gears = createGears({ body, effects, unit })
  const view = createGearView({ mover, home: options.home })

  function wear(): void {
    const { y, r } = body.shown
    // The push is not smoothed: it is added to where the body shows, as it is.
    const x = body.shown.x + body.shove
    if (x === 0 && y === 0 && r === 0) {
      if (moved) mover.style.transform = ''
      moved = false
    } else {
      moved = true
      mover.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${r.toFixed(2)}deg)`
    }
    if (body.lift === 0 && Math.abs(body.squash) < squashRest) {
      if (transformed) element.style.transform = ''
      transformed = false
      return
    }
    transformed = true
    const sx = 1 - 0.6 * body.squash
    const sy = 1 + body.squash
    element.style.transform = `translateY(${(-body.lift).toFixed(2)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
  }

  /**
   * The chat got another width (the sidebar, the side panel, the window): the particles' canvas and Ember's home move by
   * different amounts, so what is in the air would hang where Ember never was.
   */
  function clearLeftBehind(): void {
    if (homeWas === null || options.home.getBoundingClientRect().left === homeWas) return
    particles.clear()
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
    body,
    effects,
    gears,
    get held() {
      return held
    },
    set held(value) {
      held = value
    },
    get away() {
      return away
    },
    set away(value) {
      away = value
    },
    get busy() {
      return runner.busy
    },
    cheer() {
      return runner.run(cheer(body, effects, unit()))
    },
    run(motion) {
      return runner.run(motion)
    },
    cancel() {
      runner.stop()
    },
    step(ms) {
      clearLeftBehind()
      if (!held) fadeSquash(body, ms)
      runner.step(ms)
      if (!runner.busy) body.lift = 0
      const how = held ? 'held' : away || runner.busy ? 'trip' : 'free'
      const [fromX, fromY] = [body.shown.x, body.shown.y]
      const moving = follow(body, ms, how)
      if (how !== 'free' && ms > 0 && !body.quiet) {
        effects.trail(ms, ((body.shown.x - fromX) / ms) * 1000, ((body.shown.y - fromY) / ms) * 1000)
      }
      gears.step(ms)
      wear()
      view.draw(gears.all)
      particles.step(ms)
      if (particles.count > 0 || painted) {
        const over = layer()
        if (over) paint(over)
      }
      homeWas = particles.count > 0 ? options.home.getBoundingClientRect().left : null
      return (
        runner.busy ||
        held ||
        away ||
        moving ||
        body.lift !== 0 ||
        particles.count > 0 ||
        gears.all.length > 0
      )
    },
    rest() {
      runner.stop()
      Object.assign(body, createBody())
      held = false
      away = false
      particles.clear()
      gears.clear()
      wear()
      view.draw(gears.all)
      const over = layer()
      if (painted) over?.getContext('2d')?.clearRect(0, 0, over.width, over.height)
      painted = false
    }
  }
}
