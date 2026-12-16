// Left outside the window, Ember goes out in smoke. At home a match is struck along the message box, lights it again and
// burns down.
import { every, inOut, out, over, part, type Motion } from './body'
import { feet, type Tools } from './trip'

export function* match(tools: Tools): Motion {
  const { body, effects, gears, unit } = tools
  const random = tools.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)
  body.quiet = true

  // Ember goes out: its pixels leave as sparks, then smoke.
  body.shut = true
  const puffs = every(45)
  yield* over(480, (k) => {
    body.gone = 1.01 * inOut(k)
    puffs(k * 480, () => {
      const at = feet(body, unit)
      effects.spark(at.x + rnd(-4, 4) * unit, at.y - rnd(1.3, 11) * unit)
      effects.smoke(at.x + rnd(-3, 3) * unit, at.y - rnd(4.7, 11) * unit)
    })
  })
  const out0 = feet(body, unit)
  for (let i = 0; i < 5; i++) {
    effects.smoke(out0.x + rnd(-2, 2) * unit, out0.y - rnd(2, 6) * unit, { life: rnd(1, 1.7) })
  }
  yield* over(160, () => {})

  // It is home, and nothing of it shows yet.
  body.x = 0
  body.y = 0
  body.r = 0
  body.shown.x = 0
  body.shown.y = 0
  body.shown.r = 0
  body.gone = 0
  body.rise = 0
  body.shut = false

  const gear = gears.add('match', { x: 11, y: 0, pivotX: 2, pivotY: 15, front: true })
  gear.r = 40
  gear.x = 96
  gear.y = -60
  let lit = false
  /** Once lit, the flame sheds a spark every 34 ms of the phase that calls it. */
  function flame(): (passed: number) => void {
    const tick = every(34)
    return (passed) => {
      if (!lit) return
      tick(passed, () => {
        const at = gear.point(2, 1)
        effects.spark(at.x + rnd(-2, 2), at.y, {
          vx: rnd(-8, 8),
          vy: rnd(-70, -30),
          life: rnd(0.25, 0.5),
          width: rnd(2, 4.5)
        })
      })
    }
  }

  // In from the upper right, head down.
  yield* over(460, (k) => {
    gear.show(part(k, 0, 0.5))
    gear.x = 96 - 18 * inOut(k)
    gear.y = -60 + 50 * inOut(k)
    gear.r = 60 + 105 * inOut(k)
  })

  // One quick scratch to the left lights it.
  const scratch = 240
  const strike = every(8)
  yield* over(scratch, (k) => {
    gear.x = 78 - 52 * inOut(k)
    gear.r = 165 - 12 * k
    strike(k * scratch, () => {
      const at = gear.point(2, 0)
      effects.spark(at.x, at.y, { vx: rnd(20, 130), vy: rnd(-90, -10), ay: 300, life: rnd(0.2, 0.45) })
    })
    if (k >= 0.5) lit = true
  })
  const head = gear.point(2, 0)
  for (let i = 0; i < 9; i++) effects.spark(head.x, head.y, { vx: rnd(-90, 90), vy: rnd(-130, -20) })

  // To Ember, burning.
  const toEmber = 420
  const flameTo = flame()
  yield* over(toEmber, (k) => {
    const e = inOut(k)
    gear.x = 26 - 18 * e
    gear.y = -10 + 14 * e
    gear.r = 153 - 243 * e
    flameTo(k * toEmber)
  })

  // Ember lights up while the match burns.
  const lights = 760
  const flameLight = flame()
  const glow = every(40)
  yield* over(lights, (k) => {
    body.rise = out(k)
    gear.y = 4 - 3 * Math.sin(Math.PI * k)
    flameLight(k * lights)
    glow(k * lights, () => {
      if (k >= 0.8) return
      const at = { x: body.shown.x + 8 * unit, y: body.shown.y + 8 * unit }
      effects.spark(at.x + rnd(-6, 6) * unit, at.y + rnd(0, 6) * unit)
    })
  })

  // The match burns down and goes out.
  const leaves = 1000
  const flameOut = flame()
  gear.leave(
    leaves,
    (k, start) => {
      gear.x = start.x + 46 * out(k)
      gear.y = start.y - 22 * out(k)
      gear.r = start.r + 74 * inOut(k)
      if (k < 0.7) flameOut(k * leaves)
    },
    {
      from: 0.2,
      how: 'down',
      bit: (x, y) => {
        effects.smoke(x, y)
        effects.spark(x, y)
      }
    }
  )
  yield* over(120, () => {})
}
