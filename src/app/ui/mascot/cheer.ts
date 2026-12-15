// Ember's happy hops: a crouch, then two hops that get smaller, with dust and sparks. A plain function over time.
import { inOut, over, type Body, type Motion } from './body'
import type { Effects } from './effects'

/** Height in sprite pixels and length in ms of each hop. */
const hops = [
  { height: 5.5, ms: 400 },
  { height: 2.2, ms: 270 }
] as const

/** How fast a hop of one sprite pixel comes down, px/s: the speed `land` squashes and raises dust by. */
const landingSpeed = 170

export function* cheer(
  body: Body,
  effects: Effects,
  unit: number,
  random: () => number = Math.random
): Motion {
  const rnd = (a: number, b: number): number => a + random() * (b - a)

  yield* over(110, (k) => {
    body.squash = -0.12 * inOut(k)
  })

  effects.dust(180)
  for (let i = 0; i < 7; i++) {
    effects.spark(8 * unit + rnd(-7, 7) * unit, 14.5 * unit - rnd(6, 12) * unit, {
      vx: rnd(-34, 34) * unit,
      vy: rnd(-62, -26) * unit,
      ay: 60 * unit,
      life: rnd(0.4, 0.9)
    })
  }

  for (const hop of hops) {
    yield* over(hop.ms, (k) => {
      body.lift = 4 * hop.height * unit * k * (1 - k)
      body.squash = Math.max(0, 0.07 * (1 - 2 * k))
    })
    body.lift = 0
    effects.land(hop.height * landingSpeed)
  }
}
