// The paper plane: thrown fast, a sheet folds itself into a plane under Ember, flies a loop past the greeting with a dotted
// line behind, lands and burns up as it glides on.
import { approach, back, clamp, every, inOut, out, over, overBy, part, type Motion } from './body'
import type { Tools } from './trip'

type Point = readonly [number, number]

/** The point at `t` of the Bézier curve over these points (de Casteljau). */
function curveAt(points: readonly Point[], t: number): Point {
  let level = points
  while (level.length > 1) {
    level = level.slice(1).map((next, i): Point => {
      const from = level[i]
      return [from[0] + (next[0] - from[0]) * t, from[1] + (next[1] - from[1]) * t]
    })
  }
  return level[0]
}

export function* paperPlane(from: { vx: number; vy: number }, tools: Tools): Motion {
  const { body, effects, gears, world } = tools
  const { x: x0, y: y0 } = body
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)
  const d = Math.sign(from.vx) || 1
  const keep = (v: number): number => clamp(v, world.wallLeft + 30, world.wallRight - 30)
  const high = (v: number): number => clamp(v, world.ceiling + 56, world.floor - 60)
  const path: Point[] = [
    [x0, y0],
    [keep(x0 + 0.28 * clamp(from.vx, -1800, 1800)), high(y0 + 0.2 * clamp(from.vy, -1500, 1500))],
    [keep(x0 + 240 * d), high(-230)],
    [keep(-60 * d), high(-210)],
    [-150 * d, -26],
    [0, 0]
  ]
  const gear = gears.add('plane', { x: -5, y: 11, pivotX: 13, pivotY: 5, front: true })
  gear.order('out')
  body.eyes = [d as -1 | 1, 0]
  body.quiet = true

  const flies = 2300
  const dash = every(62)
  const singe = every(90)
  let last = path[0]
  let turn = d
  yield* overBy(flies, (k, dms) => {
    const here = curveAt(path, Math.min(1, k * (1.5 - 0.5 * k)))
    const vx = dms > 0 ? ((here[0] - last[0]) / dms) * 1000 : 0
    const vy = dms > 0 ? ((here[1] - last[1]) / dms) * 1000 : 0
    last = here
    if (dms > 0) turn = approach(turn, Math.abs(vx) > 24 ? Math.sign(vx) : Math.sign(turn), dms, 143)
    // Never quite edge-on, so the sheet doesn't vanish while it turns.
    const flip = Math.abs(turn) < 0.12 ? 0.12 * Math.sign(turn) : turn
    const fold = part(k, 0.02, 0.2)
    gear.show(part(k, 0, 0.1))
    gear.sx = (0.5 + 0.5 * back(fold)) * flip
    gear.sy = (0.08 + 0.92 * back(inOut(fold))) * (1 + 0.05 * Math.sin(40 * k))
    gear.r = 200 * d * (1 - out(fold))

    const level =
      clamp(((Math.atan2(vy, Math.abs(vx) + 48) * 180) / Math.PI) * Math.sign(turn), -26, 26) *
      (1 - part(k, 0.86, 1))
    body.x = here[0]
    body.y = here[1]
    body.r = dms > 0 ? approach(body.r, level, dms, 177) : body.r
    body.lean = Math.abs(turn) > 0.5 ? ((-Math.sign(turn) || 0) as -1 | 0 | 1) : 0
    body.eyes = [Math.sign(turn) as -1 | 0 | 1, 0]

    dash(k * flies, () => {
      if (k <= 0.12 || k >= 0.94) return
      const at = gear.point(1, 4)
      effects.spark(at.x, at.y, {
        vx: 0,
        vy: 0,
        ay: 0,
        drag: 9,
        life: 1.3,
        width: 3,
        inks: ['g', 'q'],
        alpha: 0.75
      })
    })
    singe(k * flies, () => {
      if (k <= 0.2) return
      const at = gear.point(rnd(3, 14), 5)
      if (random() < 0.5) effects.smoke(at.x, at.y)
      else effects.spark(at.x, at.y)
    })
  })

  // It lands, and the plane glides on and burns up.
  body.x = 0
  body.y = 0
  body.r = 0
  body.lean = 0
  effects.land(380)
  const t = Math.sign(turn) || d
  gear.leave(
    1150,
    (k, start) => {
      gear.x = start.x + 210 * t * out(k)
      gear.y = start.y - 26 * Math.sin(Math.PI * part(k, 0, 0.6)) + 34 * k * k
      gear.r = t * (-9 * Math.sin(Math.PI * k) + 16 * k * k)
      gear.sy = 1 + 0.05 * Math.sin(30 * k)
    },
    { from: 0.22, how: 'down' }
  )
  yield* over(220, () => {})
}
