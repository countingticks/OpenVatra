// What the floating sidebar does to Ember: the place it is pushed to, the skid after a push and the hops home. Plain
// functions over time, like cheer.ts.
import { clamp, inOut, out, over, type Body, type Motion } from './body'
import type { Effects } from './effects'

/** The flame starts this many sprite pixels into the picture. */
const flameAt = 3
/** It stays this many sprite pixels ahead of the panel's edge. */
const lead = 2

/** How far Ember must be from home for an edge at `edge`; 0 when the edge doesn't reach it. */
export function pushedBy(edge: number, homeLeft: number, unit: number): number {
  return Math.max(0, edge + lead * unit - (homeLeft + flameAt * unit))
}

/** How much further it slides after the push, in sprite pixels. */
const skidBy = 4.5

/** The push ends: it skids a little further, tilting back, and kicks up a little dust. */
export function* skid(
  body: Body,
  effects: Effects,
  unit: number,
  random: () => number = Math.random
): Motion {
  const from = body.shove
  yield* over(360, (k) => {
    body.shove = from + skidBy * unit * out(k)
    body.r = 7 * Math.sin(Math.PI * k)
    if (k < 0.5 && random() < 0.4) effects.dust(120, 1)
  })
}

/** Time of one hop home, and what is added once for the way. */
const hopMs = 210
const hopsExtraMs = 140
/** One hop covers about this much of the way (px). */
const hopLength = 52
const hopHeight = 20

/** The hops home, from either side: one for about every 52 px, at least one and at most five. */
export function* hopBack(body: Body, effects: Effects, unit: number): Motion {
  const from = body.shove
  const tilt = from < 0 ? 5 : -5
  const n = clamp(Math.round(Math.abs(from) / hopLength), 1, 5)
  let landed = 0
  yield* over(n * hopMs + hopsExtraMs, (k) => {
    const hops = k * n
    const h = hops % 1
    body.shove = from * (1 - inOut(k))
    body.r = tilt * Math.sin(Math.PI * k)
    body.lift = k < 1 ? hopHeight * unit * h * (1 - h) : 0
    if (Math.floor(hops) !== landed && k < 1) {
      landed = Math.floor(hops)
      effects.land(360)
    }
  })
  body.shove = 0
  body.lift = 0
  effects.land(420)
}
