// The rocket: dropped far below the box, it builds itself, shakes, lifts off in a cloud, hangs a moment above the box and
// lands on its own flame. Then it topples over.
import { approach, back, clamp, every, inOut, out, over, part, type Motion } from './body'
import { feet, type Tools } from './trip'

export function* rocket(tools: Tools): Motion {
  const { body, effects, gears, world, unit } = tools
  const { x: x0, y: y0, r: r0 } = body
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)
  const apex = Math.max(world.ceiling + 96, -150)
  const gear = gears.add('rocket', { x: 3, y: -17, pivotX: 5, pivotY: 19 })
  body.eyes = [0, -1]
  body.quiet = true

  function burn(n: number, hot = 1): void {
    const at = feet(body, unit)
    for (let i = 0; i < n; i++) {
      effects.spark(at.x + rnd(-7, 7), at.y - 4, {
        vx: rnd(-26, 26),
        vy: rnd(90, 200) * hot,
        ay: -60,
        life: rnd(0.25, 0.55),
        width: rnd(2, 4)
      })
    }
    if (random() < 0.5) {
      effects.smoke(at.x + rnd(-8, 8), at.y + 6, { vx: rnd(-30, 30), vy: rnd(10, 50) })
    }
  }

  function cloud(v: number, y = feet(body, unit).y): void {
    const d = random() < 0.5 ? -1 : 1
    effects.smoke(feet(body, unit).x + d * 6, y, {
      vx: d * rnd(40, v),
      vy: rnd(-22, -2),
      drag: 2.2,
      life: rnd(0.6, 1.2),
      grow: rnd(5, 11)
    })
  }

  /** Runs a phase like `over`, and also tells the step how many ms the step is long. */
  function* phase(ms: number, step: (k: number, dms: number) => void): Motion {
    let before = 0
    yield* over(ms, (k) => {
      step(k, (k - before) * ms)
      before = k
    })
  }

  // It builds itself and shakes until it takes off.
  const builds = 900
  const jetBuild = every(16)
  yield* phase(builds, (k) => {
    const on = part(k, 0.5, 1)
    gear.show(part(k, 0, 0.42))
    gear.y = -10 * (1 - back(part(k, 0, 0.45)))
    body.squash = -0.14 * inOut(on)
    body.x = x0 + 2 * on * on * Math.sin(140 * k)
    body.r = r0 * (1 - out(k))
    jetBuild(k * builds, () => {
      if (on <= 0) return
      cloud(60 + 120 * on)
      if (on > 0.3) burn(1, 0.6)
    })
  })

  // It lifts off, and leans the way it moves.
  const flies = 1050
  const jetFly = every(16)
  let tilt = 0
  let lastX = x0
  yield* phase(flies, (k, dms) => {
    const x = x0 * (1 - inOut(part(k, 0.08, 1)))
    if (dms > 0) tilt = approach(tilt, clamp(0.037 * (((x - lastX) / dms) * 1000), -15, 15), dms, 130)
    lastX = x
    body.x = x
    body.y = y0 + (apex - y0) * inOut(k ** 1.25)
    body.r = tilt
    body.squash = 0.17 * Math.sin(Math.PI * part(k, 0, 0.8))
    jetFly(k * flies, () => {
      burn(k < 0.8 ? 2 : 1)
      if (k < 0.25) cloud(170, y0 + 46)
    })
  })

  // It hangs a moment, then comes down on its flame.
  body.eyes = [0, 1]
  const down = 1150
  const jetDown = every(16)
  yield* phase(down, (k, dms) => {
    body.y = apex * (1 - inOut(k))
    body.x = 3 * (1 - k) * Math.sin(9 * k)
    if (dms > 0) tilt = approach(tilt, 0, dms, 230)
    body.r = tilt + 2.5 * (1 - k) * Math.sin(7 * k)
    jetDown(k * down, () => {
      if (k >= 0.95) return
      burn(1, 0.5 + 0.6 * Math.sin(Math.PI * k))
      if (body.y > -70) cloud(180 + body.y, 44)
    })
  })

  body.x = 0
  body.y = 0
  body.r = 0
  effects.land(560)
  let struck = false
  gear.leave(
    1300,
    (k, start) => {
      const a = part(k, 0.04, 0.42)
      const b = part(k, 0.42, 0.56)
      const c = part(k, 0.56, 0.64)
      gear.r = (k < 0.05 ? -3 * Math.sin(60 * k) : 0) + 88 * a ** 2.4 - 56 * b * (1 - b) - 16 * c * (1 - c)
      gear.x = start.x + 30 * inOut(a)
      gear.y = start.y + 26 * a * a
      if (a >= 1 && !struck) {
        struck = true
        effects.dust(520, undefined, gear.point(5, 4))
        effects.dust(300, undefined, gear.point(5, 15))
      }
    },
    { from: 0.6, bit: (x, y) => (random() < 0.5 ? effects.smoke(x, y) : effects.spark(x, y)) }
  )
  yield* over(240, () => {})
}
