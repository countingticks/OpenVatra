// Ember's ways home after it was let go: plain functions over time, like the cheer. They move the body's wanted
// place (x, y, r) and face; the component makes `shown` follow.
import { clamp, inOut, out, over, type Body, type Motion } from './body'
import type { Effects } from './effects'

/** What Ember can hit, as offsets of its top left corner from home. */
export interface World {
  /** The box's edge to stand on: from left to right. */
  left: number
  right: number
  wallLeft: number
  wallRight: number
  ceiling: number
  floor: number
}

export type Way = 'relight' | 'near' | 'fall' | 'leap'

export function wayHome(drop: { x: number; y: number; speed: number; outside: boolean }): Way {
  if (drop.outside) return 'relight'
  if (Math.hypot(drop.x, drop.y) < 56 && drop.speed < 900) return 'near'
  if (drop.speed >= 900 || drop.y < -6) return 'fall'
  return 'leap'
}

interface Tools {
  body: Body
  effects: Effects
  world: World
  unit: number
  random?: () => number
}

const gravity = 2400
const longestSimStep = 32

export function goHome(way: Way, from: { vx: number; vy: number }, tools: Tools): Motion {
  const { body } = tools
  function* run(): Motion {
    if (way === 'near') yield* near(tools)
    else if (way === 'relight') yield* relight(tools)
    else if (way === 'fall') yield* fall(from, tools)
    else yield* leap(tools)
    body.x = 0
    body.y = 0
    body.r = 0
    body.gone = 0
    body.rise = 1
    body.shut = false
    body.quiet = false
    body.lean = 0
    body.eyes = null
  }
  return run()
}

/** Straight home within 260 ms, from wherever it is. */
export function* cutShort(body: Body): Motion {
  // From where it shows, and with no lag: this is the one motion that has to be over in time.
  const { x, y, r } = body.shown
  body.shut = false
  body.quiet = false
  body.lean = 0
  body.gone = 0
  body.rise = 1
  body.eyes = null
  yield* over(260, (k) => {
    const rest = 1 - out(k)
    body.x = body.shown.x = x * rest
    body.y = body.shown.y = y * rest
    body.r = body.shown.r = r * rest
  })
  body.x = body.y = body.r = 0
  body.shown.x = body.shown.y = body.shown.r = 0
}

/** Where the feet show now, px from home. */
function feet(body: Body, unit: number): { x: number; y: number } {
  return { x: body.shown.x + 8 * unit, y: body.shown.y - body.lift + 14.5 * unit }
}

function* near({ body }: Tools): Motion {
  const { x, y, r } = body
  yield* over(420, (k) => {
    const e = 1 - Math.cos(2 * Math.PI * k) * Math.exp(-4.6 * k)
    body.x = x * (1 - e)
    body.y = y * (1 - e)
    body.r = r * (1 - out(k))
  })
}

function* settle({ body, effects }: Tools, speed: number): Motion {
  effects.land(speed)
  body.shut = true
  yield* over(120, () => {})
  body.shut = false
}

function* fall(from: { vx: number; vy: number }, tools: Tools): Motion {
  const { body, effects, world, unit } = tools
  let vx = clamp(from.vx, -2200, 2200)
  let vy = clamp(from.vy, -1800, 1800)
  let resting = false
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)

  function advance(ms: number): void {
    const t = ms / 1000
    vy += gravity * t
    const before = body.y
    body.x += vx * t
    body.y += vy * t
    if (body.x < world.wallLeft || body.x > world.wallRight) {
      // The sparks fly away from the wall it hit.
      const side = body.x < world.wallLeft ? 1 : -1
      body.x = side === 1 ? world.wallLeft : world.wallRight
      const at = feet(body, unit)
      for (let i = 0; i < Math.abs(vx) / 110; i++) {
        effects.spark(at.x - side * 7 * unit, at.y - rnd(2, 13) * unit, {
          vx: side * rnd(30, 190),
          vy: rnd(-110, 60),
          ay: 300
        })
      }
      vx *= -0.6
    }
    if (body.y < world.ceiling) {
      body.y = world.ceiling
      vy = 0.4 * Math.abs(vy)
    }
    // In the air it squashes by its speed; at a slow pace the squash is left to fade by itself.
    if (Math.abs(vy) > 300) body.squash = clamp(Math.abs(vy) / 9000, 0, 0.12)
    const onBox = before <= 0 && body.y >= 0 && vy > 0 && body.x > world.left && body.x < world.right
    if (onBox || (body.y >= world.floor && vy > 0)) {
      body.y = onBox ? 0 : world.floor
      vx *= 0.6
      effects.land(vy)
      if (vy < 240) {
        resting = true
        body.r = 0
        return
      }
      vy *= -0.42
    }
    body.r += (clamp(0.014 * vx, -16, 16) - body.r) * (1 - Math.exp(-ms / 80))
    body.eyes = [0, vy > 0 ? 1 : -1]
  }

  let ms: number
  do {
    ms = yield
    const steps = Math.max(1, Math.ceil(ms / longestSimStep))
    for (let i = 0; i < steps && !resting; i++) advance(ms / steps)
  } while (!resting)

  body.eyes = null
  yield* settle(tools, 500)
  if (body.y === 0) yield* hop(tools)
  else yield* leap(tools)
}

function* hop(tools: Tools): Motion {
  const { body, effects } = tools
  const x0 = body.x
  const n = clamp(Math.round(Math.abs(x0) / 60), 1, 7)
  let landed = 0
  body.eyes = [(-Math.sign(x0) || 0) as -1 | 0 | 1, 0]
  yield* over(n * 215 + 120, (k) => {
    const part = k * n
    const h = part - Math.floor(part)
    body.x = x0 * (1 - inOut(k))
    body.y = -68 * h * (1 - h)
    body.r = -Math.sign(x0) * 5 * Math.sin(Math.PI * k)
    const done = Math.floor(part + 1e-9)
    if (done > landed) {
      landed = done
      effects.land(600)
    }
  })
  body.y = 0
}

function* leap(tools: Tools): Motion {
  const { body, effects } = tools
  const { x: x0, y: y0 } = body
  const side = (-Math.sign(x0) || 0) as -1 | 0 | 1
  body.eyes = [side, -1]
  yield* over(170, (k) => {
    body.squash = -0.17 * inOut(k)
  })
  effects.dust(620)
  const height = 80 + 0.3 * Math.abs(y0)
  yield* over(680, (k) => {
    const e = k + (0.12 * Math.sin(2 * Math.PI * k)) / Math.PI
    body.x = x0 * (1 - e)
    body.y = y0 * (1 - k) - 4 * height * k * (1 - k)
    body.r = -Math.sign(x0) * 14 * Math.sin(Math.PI * k)
    body.squash = 0.12 * (1 - 2 * k) * (k > 0.5 ? -0.6 : 1)
  })
  body.x = 0
  body.y = 0
  body.r = 0
  body.eyes = null
  yield* settle(tools, 900)
}

function* relight(tools: Tools): Motion {
  const { body, effects, unit } = tools
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)
  const middle = (): { x: number; y: number } => ({ x: body.shown.x + 8 * unit, y: body.shown.y + 8 * unit })

  body.shut = true
  let nextPuff = 45
  const feetAt = (): { x: number; y: number } => feet(body, unit)
  yield* over(480, (k) => {
    body.gone = 1.01 * inOut(k)
    while (k * 480 >= nextPuff) {
      nextPuff += 45
      const at = feetAt()
      effects.spark(at.x + rnd(-4, 4) * unit, at.y - rnd(1.3, 11) * unit)
      effects.smoke(at.x + rnd(-3, 3) * unit, at.y - rnd(4.7, 11) * unit)
    }
  })
  const at = feetAt()
  for (let i = 0; i < 5; i++) {
    effects.smoke(at.x + rnd(-2, 2) * unit, at.y - rnd(2, 6) * unit, { life: rnd(1, 1.7) })
  }
  yield* over(160, () => {})

  body.x = 0
  body.y = 0
  body.r = 0
  body.shown.x = 0
  body.shown.y = 0
  body.shown.r = 0
  body.gone = 0
  body.rise = 0
  body.shut = false
  let nextSpark = 40
  yield* over(640, (k) => {
    body.rise = out(k)
    while (k < 0.8 && k * 640 >= nextSpark) {
      nextSpark += 40
      const at = middle()
      effects.spark(at.x + rnd(-6, 6) * unit, at.y + rnd(0, 6) * unit)
    }
  })
}
