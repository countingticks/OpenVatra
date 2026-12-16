// What the ways home share: the world Ember can hit, the tools a motion works with, and where its feet are.
import type { Body } from './body'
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
