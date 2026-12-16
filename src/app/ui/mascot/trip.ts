// What the ways home share: the world Ember can hit, the tools a motion works with, where its feet are, and the fall.
import { clamp, type Body, type Motion } from './body'
import type { Effects } from './effects'
import type { Gears } from './gears'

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

export interface Tools {
  body: Body
  effects: Effects
  gears: Gears
  world: World
  unit: number
  random?: () => number
}

/** A simulated step is split above this many ms, so a long frame doesn't skip through a wall. */
export const longestSimStep = 32

/** Where the feet show now, px from home. */
export function feet(body: Body, unit: number): { x: number; y: number } {
  return { x: body.shown.x + 8 * unit, y: body.shown.y - body.lift + 14.5 * unit }
}

const gravity = 2400

/** Falls with its own speed and bounces until it rests: y is 0 on the box, `world.floor` beside it. */
export function* tumble(from: { vx: number; vy: number }, tools: Tools): Motion {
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
}
