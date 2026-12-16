// The skateboard: dropped just above the box's edge, Ember lands, a board rolls in, it hops on and rides home (with an ollie
// from far out). Then the board rolls off the box. A drop that misses the box takes the rocket instead.
import { every, inOut, out, over, part, type Motion } from './body'
import { rocket } from './rocket'
import { tumble, type Tools } from './trip'

/** Falls first; a drop that misses the box takes the rocket. */
export function* skateboard(from: { vx: number; vy: number }, tools: Tools): Motion {
  yield* tumble(from, tools)
  if (tools.body.y === 0) yield* ride(tools)
  else yield* rocket(tools)
}

function* ride(tools: Tools): Motion {
  const { body, effects, gears, unit } = tools
  const x0 = body.x
  const s: -1 | 1 = x0 < 0 ? -1 : 1
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)
  const gear = gears.add('board', { x: -1, y: 14, pivotX: 9, pivotY: 2, front: true })
  body.quiet = true
  body.eyes = [s, 0]
  gear.x = 95 * s

  function wheels(n = 1): void {
    const at = gear.point(s > 0 ? 14 : 3, 4)
    for (let i = 0; i < n; i++) {
      effects.spark(at.x, at.y, {
        vx: s * rnd(30, 90),
        vy: -rnd(4, 36),
        ay: 40,
        drag: 3,
        life: rnd(0.25, 0.5),
        width: rnd(1.4, 2.6),
        grow: 3,
        inks: ['q', 'g'],
        alpha: 0.6
      })
    }
  }

  // The board rolls in and Ember hops on.
  const rolls = 430
  const gritIn = every(48)
  yield* over(rolls, (k) => {
    const j = part(k, 0.3, 1)
    body.y = -9 * inOut(j) - 120 * j * (1 - j)
    body.r = -6 * s * Math.sin(Math.PI * j)
    body.squash = 0.1 * Math.sin(Math.PI * j)
    gear.show(part(k, 0, 0.4))
    gear.x = 95 * s * (1 - out(k))
    gear.y = 9 - 9 * inOut(part(k, 0.55, 1)) - body.y
    gritIn(k * rolls, () => {
      if (k < 0.8) wheels()
    })
  })
  gear.y = 0
  body.squash = -0.13
  wheels(4)

  // It rides home, and jumps on the way when it is far out.
  const length = 620 + 2 * Math.abs(x0)
  const gritRide = every(48)
  const lines = every(100)
  body.eyes = [-s as -1 | 1, 0]
  let wasAir = false
  yield* over(length, (k) => {
    const go = Math.sin(Math.PI * k)
    const j = Math.abs(x0) > 200 ? part(k, 0.42, 0.64) : 0
    const h = 136 * j * (1 - j)
    const air = j > 0 && j < 1
    body.x = x0 * (1 - inOut(k))
    body.y = -9 - h + (h === 0 ? 0.5 * go * Math.sin(70 * k) : 0)
    body.r = s * (6 * go * (k < 0.5 ? -1 : 0.6) - (air ? 12 * Math.sin(2 * Math.PI * j) : 0))
    body.lean = go > 0.45 ? s : 0
    if (air) body.squash = 0.1 * Math.cos(Math.PI * j)
    else if (wasAir) {
      body.squash = -0.12
      wheels(7)
    }
    wasAir = air
    gritRide(k * length, () => {
      if (!air && go > 0.25) wheels()
    })
    lines(k * length, () => {
      if (go <= 0.75) return
      effects.spark(body.shown.x + 8 * unit + s * rnd(16, 40), body.shown.y + rnd(8, 40), {
        vx: 60 * s,
        vy: 0,
        ay: 0,
        drag: 2.5,
        life: 0.28,
        width: rnd(12, 26),
        height: 1.4,
        inks: ['g'],
        alpha: 0.4
      })
    })
  })
  body.lean = 0

  // The board rolls off the box, from the right off its left end; Ember steps down.
  const leaves = 1050
  const gritOff = every(48)
  gear.leave(
    leaves,
    (k, start) => {
      const edge = s > 0 ? part(k, 0.2, 1) : 0
      gear.x = start.x + (s > 0 ? -165 * k : 170 * out(k))
      gear.y = start.y + 9 + 230 * edge * edge
      gear.r = -150 * s * edge * edge
      gritOff(k * leaves, () => {
        if (edge === 0 && k < 0.7) wheels()
      })
    },
    { from: 0.5 }
  )
  yield* over(380, (k) => {
    body.x = 0
    body.r = 0
    body.y = -9 * (1 - k) - 96 * k * (1 - k)
    body.squash = k < 0.5 ? 0.09 * (1 - 2 * k) : 0
  })
  effects.land(620)
  yield* over(140, () => {})
}
