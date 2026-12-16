// The parachute: dropped high above the box, Ember falls, a streamer shoots up and fills with air, and it sways home. The
// further out it is, the longer it hangs, so it lands as it arrives. Afterwards the canopy sags and crumbles.
import { back, clamp, glide, inOut, out, over, part, type Motion } from './body'
import { longestSimStep, type Tools } from './trip'

/** Where the canopy is on Ember, in sprite pixels from its top left corner. */
const worn = { x: -5, y: -15, pivotX: 12.5, pivotY: 19 }

export function* parachute(tools: Tools): Motion {
  const { body, effects, gears } = tools
  const { x: x0, y: y0, r: r0 } = body
  // Seconds in the air: as long as the fall needs, and for the sideways drift (at most 220 px/s) too.
  const hang = Math.max(0.35 - y0 / 115, (Math.abs(x0) * 1.25) / 220)
  const gear = gears.add('chute', worn)
  let vy = 40
  let s = 0
  let landed = false
  body.eyes = [0, 1]

  function advance(t: number): void {
    s += t
    const open = part(s, 0.1, 0.52)
    const calm = inOut(open)
    const bloom = clamp(back(calm), 0, 1.1)
    const k = clamp(s / hang, 0, 1)
    vy += (1000 * (1 - calm) + (-body.y / Math.max(0.06, hang - s) - vy) * 9 * calm) * t
    gear.show(Math.max(gear.amount, part(s, 0.06, 0.28)))
    const sway = Math.sin(6 * s) * 0.03 * open
    gear.sx = (0.14 + 0.86 * bloom) * (1 + sway)
    gear.sy = 1.35 - 0.35 * bloom - sway
    gear.r = -0.7 * body.r
    if (open < 1) body.squash = 0.1 * Math.sin(Math.PI * open)
    const a = open * (1 - k)
    body.eyes = [a > 0.1 ? ((-Math.sign(Math.round(body.x / 30)) || 0) as -1 | 0 | 1) : 0, 1]
    body.quiet = open > 0.5
    body.x = x0 * (1 - glide(k)) + 15 * a * Math.sin(3.4 * s)
    body.y = Math.min(0, body.y + vy * t)
    body.r = r0 * (1 - open) + 9 * a * Math.cos(3.4 * s)
    landed = k >= 1 && body.y > -1
  }

  while (!landed) {
    const ms: number = yield
    const steps = Math.max(1, Math.ceil(ms / longestSimStep))
    for (let i = 0; i < steps && !landed; i++) advance(ms / steps / 1000)
  }

  body.x = 0
  body.y = 0
  body.r = 0
  effects.land(420)
  gear.leave(
    1250,
    (k, start) => {
      gear.x = start.x + 64 * out(k)
      gear.y = start.y + 58 * inOut(k) + 3 * Math.sin(9 * k)
      gear.r = 34 * inOut(k) + 6 * (1 - k) * Math.sin(8 * k)
      gear.sx = 1 - 0.25 * k + 0.05 * Math.sin(14 * k)
      gear.sy = 1 - 0.62 * inOut(part(k, 0, 0.7))
    },
    { from: 0.4 }
  )
  yield* over(200, () => {})
}
