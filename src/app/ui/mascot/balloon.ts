// The hot-air balloon: dropped a little below the box's edge, three breaths of fire fill a balloon, it floats home and
// rises away without its passenger.
import { approach, back, clamp, every, inOut, out, over, overBy, part, type Motion } from './body'
import type { Gear, Pose } from './gears'
import type { Tools } from './trip'

export function* balloon(tools: Tools): Motion {
  const { body, effects, gears, unit } = tools
  const { x: x0, y: y0, r: r0 } = body
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)
  const envelope = gears.add('balloon', { x: -4, y: -24, pivotX: 11.5, pivotY: 35 })
  const basket = gears.add('basket', { x: 1, y: 11, pivotX: 7, pivotY: 4, front: true })
  body.eyes = [0, -1]
  body.quiet = true

  function burn(): void {
    effects.spark(body.shown.x + 8 * unit + rnd(-6, 6), body.shown.y + 2, {
      vx: rnd(-14, 14),
      vy: rnd(-150, -80),
      drag: 2.6,
      life: rnd(0.25, 0.5)
    })
  }

  // Three breaths of fire fill it. The fire burns every 30 ms of a breath, so the time of one counts only while it blows.
  const fills = 1150
  const heatFill = every(30)
  let blown = 0
  yield* overBy(fills, (k, dms) => {
    const breath = [0, 1, 2]
    const full = breath.reduce((sum, i) => sum + inOut(part(k, 0.1 + 0.29 * i, 0.32 + 0.29 * i)), 0) / 3
    const blow = breath.some((i) => k > 0.08 + 0.29 * i && k < 0.24 + 0.29 * i)
    basket.show(part(k, 0, 0.25))
    basket.y = 6 * (1 - out(part(k, 0, 0.3)))
    envelope.show(part(k, 0.06, 0.36))
    envelope.sx = 0.16 + 0.84 * back(full)
    envelope.sy = 0.08 + 0.92 * full
    envelope.r = 6 * (1 - full) * Math.sin(11 * k)
    body.y = y0 - 5 * inOut(part(k, 0.75, 1))
    body.r = r0 * (1 - out(k))
    body.squash = approach(body.squash, blow ? 0.12 : 0, dms, 110)
    if (blow) blown += dms
    heatFill(blown, burn)
  })

  // It floats home, further for a longer way.
  const floats = clamp(1500 + 3 * Math.hypot(x0, y0), 1800, 3800)
  const y1 = body.y
  const heatFloat = every(30)
  blown = 0
  yield* overBy(floats, (k, dms) => {
    const a = Math.sin(Math.PI * k)
    body.x = x0 * (1 - inOut(k)) + 8 * a * Math.sin(8.5 * k)
    body.y = y1 * (1 - inOut(Math.min(1, 1.22 * k))) - 36 * a * a
    body.r = 4 * a * Math.cos(8.5 * k)
    envelope.r = -1.4 * body.r
    envelope.sx = 1 + 0.018 * Math.sin(20 * k)
    envelope.sy = 1 - 0.018 * Math.sin(20 * k)
    body.eyes = [(-Math.sign(Math.round(body.x / 30)) || 0) as -1 | 0 | 1, k < 0.55 ? -1 : 1]
    const blow = k < 0.62 && (5 * k) % 1 < 0.45
    body.squash = approach(body.squash, blow ? 0.07 : 0, dms, 158)
    if (blow) blown += dms
    heatFloat(blown, burn)
  })

  body.x = 0
  body.y = 0
  body.r = 0
  effects.land(260)
  yield* over(110, () => {})

  // Balloon and basket rise away without it, while it hops once, looking up.
  const rises =
    (gear: Gear): ((k: number, start: Pose) => void) =>
    (k, start) => {
      gear.x = start.x + 30 * inOut(k) + 10 * k * Math.sin(7 * k)
      gear.y = start.y - 260 * k * k
      gear.r = 0
      gear.sx = 1
      gear.sy = 1
    }
  envelope.leave(1500, rises(envelope), { from: 0.42, how: 'down' })
  basket.leave(1500, rises(basket), { from: 0.5 })
  body.eyes = [0, -1]
  yield* over(360, (k) => {
    body.y = -68 * k * (1 - k)
  })
  effects.land(520)
  yield* over(160, () => {})
}
