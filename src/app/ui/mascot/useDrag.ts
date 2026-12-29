// Picking Ember up: the pointer part of dragging. It turns pointer events into a held body, and a let-go into one of the
// ways home (waysHome.ts). What moves and what shows is the body and the hops; this only decides.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { clamp, type Body, type Motion } from './body'
import { cheer } from './cheer'
import type { Hops } from './hops'
import type { World } from './trip'
import { cutShort, goHome, wayHome } from './waysHome'

export interface Roam {
  /** What Ember stands on: an element as wide as the message box. */
  ground: React.RefObject<HTMLElement | null>
  /** Where it can be dropped; outside it, under its top 40 px (the title bar) or in its last pixels, it goes out. */
  area: React.RefObject<HTMLElement | null>
  /** True from picking it up until it is home. */
  onAway(away: boolean): void
}

interface DragOptions {
  /** The canvas the pointer goes down on. */
  canvas: React.RefObject<HTMLCanvasElement | null>
  /** The element around it that never moves: Ember's home. */
  home: React.RefObject<HTMLElement | null>
  hops: React.RefObject<Hops | null>
  roam: Roam | undefined
  /** Motion is off: a roam that goes brings Ember home at once, without a trip. */
  still: boolean
  /** One sprite pixel in px. */
  unit: number
  /** Whether a click would be accepted now. */
  accepts(): boolean
  /** Picked up: awake, and the screen frames it needs. */
  pickedUp(): void
  /** Home after a trip: the happy face (the hops follow in the same motion). */
  arrived(): void
  /** Asks for screen frames. */
  frames(): void
}

/** A drag starts after the pointer moved this far (px). */
const dragAfter = 4
/** Within this of the area's sides, in the title bar or in its last pixels, a drop goes out. */
const sideMargin = 8
const topMargin = 40
const bottomMargin = 4

interface Sample {
  t: number
  x: number
  y: number
}

const nowhere: World = { left: 0, right: 0, wallLeft: 0, wallRight: 0, ceiling: 0, floor: 0 }

const lookBack = (value: number): -1 | 0 | 1 => (Math.abs(value) > 30 ? (value > 0 ? -1 : 1) : 0)

export function useDrag(options: DragOptions): void {
  const latest = useRef(options)
  const lastRoam = useRef<Roam | undefined>(options.roam)
  useLayoutEffect(() => {
    latest.current = options
    if (options.roam) lastRoam.current = options.roam
  })
  // An unmounting Ember just stops; a roam that goes while Ember is away brings it home.
  const leaving = useRef(false)
  useLayoutEffect(() => {
    leaving.current = false
    return () => {
      leaving.current = true
    }
  }, [])

  const enabled = options.roam !== undefined
  const { canvas } = options

  useEffect(() => {
    const found = canvas.current
    if (!enabled || !found) return
    const element: HTMLCanvasElement = found

    let phase: 'idle' | 'pressed' | 'held' | 'trip' = 'idle'
    let pointerId: number | undefined
    let start = { x: 0, y: 0 }
    let goal = { x: 0, y: 0 }
    let samples: Sample[] = []
    let suppress = false
    /** What Ember can hit on the trip that runs. */
    let world: World = { ...nowhere }
    /** Where home was in the window when it was last looked at. */
    let homeAt = { left: 0, top: 0 }

    const hops = (): Hops | null => latest.current.hops.current
    const onAway = (away: boolean): void => (lastRoam.current ?? latest.current.roam)?.onAway(away)

    const sample = (event: PointerEvent): Sample => ({
      t: performance.now(),
      x: event.clientX,
      y: event.clientY
    })

    /** The pointer's speed over the last 80 ms of moves; 0 when the last move is older than 60 ms. */
    function speed(): { vx: number; vy: number } {
      const last = samples.at(-1)
      if (!last || performance.now() - last.t > 60) return { vx: 0, vy: 0 }
      const first = samples.find((s) => last.t - s.t <= 80) ?? last
      const dt = last.t - first.t
      if (dt <= 0) return { vx: 0, vy: 0 }
      return { vx: ((last.x - first.x) / dt) * 1000, vy: ((last.y - first.y) / dt) * 1000 }
    }

    function* holding(body: Body): Motion {
      for (;;) {
        const ms: number = yield
        const follow = 1 - Math.exp(-ms / 50)
        const tilt = 1 - Math.exp(-ms / 90)
        body.x += (goal.x - body.x) * follow
        body.y += (goal.y - body.y) * follow
        const { vx } = speed()
        body.r += (clamp(0.016 * vx, -18, 18) - body.r) * tilt
        body.squash += (0.06 - body.squash) * tilt
        body.lean = Math.abs(vx) > 140 ? (vx > 0 ? -1 : 1) : 0
        const [dx, dy] = [lookBack(body.x), lookBack(body.y)]
        body.eyes = dx === 0 && dy === 0 ? null : [dx, dy]
      }
    }

    function measure(): World | null {
      const { roam, home } = latest.current
      const ground = roam?.ground.current?.getBoundingClientRect()
      const area = roam?.area.current?.getBoundingClientRect()
      const here = home.current?.getBoundingClientRect()
      if (!ground || !area || !here) return null
      return {
        left: ground.left - here.left - here.width / 2,
        right: ground.right - here.left - here.width / 2,
        wallLeft: area.left - here.left,
        wallRight: area.right - here.left - here.width,
        ceiling: area.top - here.top,
        floor: area.bottom - here.top - here.height
      }
    }

    /**
     * The chat got another size (the sidebar, the side panel), and home moved with the message box. Held, Ember stays under
     * the pointer; on a trip it goes along, between the chat's new walls.
     */
    function areaChanged(): void {
      const h = hops()
      const here = latest.current.home.current?.getBoundingClientRect()
      if (!h || !here) return
      const [dx, dy] = [here.left - homeAt.left, here.top - homeAt.top]
      homeAt = { left: here.left, top: here.top }
      if (phase === 'trip') Object.assign(world, measure())
      if (phase !== 'held' || (dx === 0 && dy === 0)) return
      start = { x: start.x + dx, y: start.y + dy }
      goal = { x: goal.x - dx, y: goal.y - dy }
      h.body.x -= dx
      h.body.y -= dy
      h.step(0)
    }

    function isOutside(x: number, y: number): boolean {
      const area = latest.current.roam?.area.current?.getBoundingClientRect()
      if (!area) return false
      return (
        x <= area.left + sideMargin ||
        x >= area.right - sideMargin ||
        y <= area.top + topMargin ||
        y >= area.bottom - bottomMargin
      )
    }

    /** On its way home it lets the mouse through: it may pass over the buttons of the title bar. */
    function letThrough(on: boolean): void {
      if (latest.current.home.current) latest.current.home.current.style.pointerEvents = on ? 'none' : ''
    }

    function release(): void {
      if (pointerId === undefined) return
      try {
        element.releasePointerCapture(pointerId)
      } catch {
        // The pointer is gone already.
      }
    }

    /** Over when Ember is home: tells the parent, and with `happy` goes on into the cheer. */
    function* arriving(motion: Motion, happy: boolean): Motion {
      letThrough(true)
      yield* motion
      letThrough(false)
      const h = hops()
      if (h) h.away = false
      phase = 'idle'
      onAway(false)
      if (!h || !happy) return
      latest.current.arrived()
      yield* cheer(h.body, h.effects, latest.current.unit)
    }

    function homeAtOnce(): void {
      hops()?.rest()
      letThrough(false)
      phase = 'idle'
      onAway(false)
    }

    function endHold(): void {
      window.removeEventListener('keydown', escape, true)
      element.style.cursor = 'grab'
      const h = hops()
      if (h) {
        h.held = false
        h.cancel()
        h.body.lean = 0
      }
      release()
    }

    function springBack(): void {
      if (phase !== 'held') return
      endHold()
      const h = hops()
      const measured = measure()
      if (!h || !measured) {
        homeAtOnce()
        return
      }
      phase = 'trip'
      world = measured
      h.run(
        arriving(
          goHome(
            'near',
            { vx: 0, vy: 0 },
            { body: h.body, effects: h.effects, gears: h.gears, world, unit: latest.current.unit }
          ),
          true
        )
      )
      latest.current.frames()
    }

    function escape(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      springBack()
    }

    function pickUp(): void {
      const h = hops()
      if (!h) {
        phase = 'idle'
        return
      }
      phase = 'held'
      const here = latest.current.home.current?.getBoundingClientRect()
      if (here) homeAt = { left: here.left, top: here.top }
      suppress = true
      h.held = true
      h.away = true
      element.style.cursor = 'grabbing'
      latest.current.pickedUp()
      onAway(true)
      window.addEventListener('keydown', escape, true)
      h.run(holding(h.body))
      latest.current.frames()
    }

    function drop(event: PointerEvent): void {
      const h = hops()
      const { vx, vy } = speed()
      const measured = measure()
      const outside = isOutside(event.clientX, event.clientY)
      const [x, y] = h ? [h.body.x, h.body.y] : [0, 0]
      endHold()
      if (!h) {
        homeAtOnce()
        return
      }
      phase = 'trip'
      const way = measured ? wayHome({ x, y, speed: Math.hypot(vx, vy), outside }) : 'near'
      world = measured ?? { ...nowhere }
      h.run(
        arriving(
          goHome(
            way,
            { vx, vy },
            {
              body: h.body,
              effects: h.effects,
              gears: h.gears,
              world,
              unit: latest.current.unit
            }
          ),
          true
        )
      )
      latest.current.frames()
    }

    function down(event: PointerEvent): void {
      if (phase !== 'idle' || event.button !== 0 || !latest.current.accepts()) return
      suppress = false
      phase = 'pressed'
      pointerId = event.pointerId
      start = { x: event.clientX, y: event.clientY }
      samples = [sample(event)]
      try {
        element.setPointerCapture(event.pointerId)
      } catch {
        // The pointer is gone already: the moves still arrive through the window.
      }
    }

    function move(event: PointerEvent): void {
      if ((phase !== 'pressed' && phase !== 'held') || event.pointerId !== pointerId) return
      const now = sample(event)
      samples = [...samples.filter((s) => now.t - s.t <= 200), now]
      goal = { x: event.clientX - start.x, y: event.clientY - start.y }
      if (phase === 'pressed') {
        if (Math.hypot(goal.x, goal.y) < dragAfter) return
        pickUp()
      }
    }

    function up(event: PointerEvent): void {
      if ((phase !== 'pressed' && phase !== 'held') || event.pointerId !== pointerId) return
      if (phase === 'pressed') {
        // A plain click: the browser lets go of the pointer and sends the click, which Ember's own listener handles.
        phase = 'idle'
        return
      }
      drop(event)
    }

    function lost(event: PointerEvent): void {
      if (event.pointerId !== pointerId) return
      if (phase === 'pressed') phase = 'idle'
      else springBack()
    }

    /** The click that follows a drag is not a click. */
    function swallow(event: MouseEvent): void {
      if (!suppress || event.target !== element) return
      suppress = false
      event.stopImmediatePropagation()
      event.preventDefault()
    }

    element.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', lost)
    window.addEventListener('lostpointercapture', lost)
    window.addEventListener('click', swallow, true)
    // Between layout and paint, so what it moves is in the same frame. Not in jsdom.
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(areaChanged) : null
    const area = latest.current.roam?.area.current
    if (area) sizes?.observe(area)

    return () => {
      sizes?.disconnect()
      element.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', lost)
      window.removeEventListener('lostpointercapture', lost)
      window.removeEventListener('click', swallow, true)
      window.removeEventListener('keydown', escape, true)
      element.style.cursor = latest.current.roam ? 'grab' : ''
      if (phase === 'held') release()
      const h = hops()
      if (leaving.current || !h) return
      // Gear left over from a trip that is already done must not ride along when the box slides down.
      if (h.gears.all.length > 0) {
        h.gears.dissolve()
        latest.current.frames()
      }
      if (phase !== 'held' && phase !== 'trip') return
      h.held = false
      h.cancel()
      if (latest.current.still) {
        homeAtOnce()
        return
      }
      // The parent took the roam away (a message was sent, another chat opened): straight home, no cheer.
      phase = 'trip'
      h.run(arriving(cutShort(h.body), false))
      latest.current.frames()
    }
  }, [enabled, canvas])
}
