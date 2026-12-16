// Gear: pixel art that builds itself and falls apart, pixel by pixel. No DOM: the cover of each pixel is data that
// gearView.ts draws, and the particles go through the effects.
import { clamp, inOut, part, type Body } from './body'
import type { Effects } from './effects'
import { pictureOf, type GearName, type Picture } from './gearArt'
import { grain } from './grain'

/** Told where a pixel left, px from home, ready for `effects.spark` and `effects.smoke`. */
export type Bit = (x: number, y: number) => void

export interface Pose {
  x: number
  y: number
  r: number
  sx: number
  sy: number
}

type Order = 'up' | 'down' | 'out' | 'grain'

export interface Gear extends Pose {
  readonly picture: Picture
  /** Its top left corner, and its pivot from that corner, in px; `unit` is the size of one of its pixels. The corner is
   *  from Ember's shown place while worn, from home after it left. */
  readonly base: { left: number; top: number; pivotX: number; pivotY: number; unit: number }
  readonly front: boolean
  readonly worn: boolean
  readonly amount: number
  /** How much of each pixel shows, 0–1. The same array every time. */
  readonly cover: Float32Array
  /** Goes up whenever `cover` changes. */
  readonly version: number
  /** The order pixels come and go in: from the ground up, the top down, the middle out, or loosely. */
  order(how: Order): void
  show(amount: number, bit?: Bit): void
  /** Where a place in the picture (sprite pixels) is now, px from home. */
  point(x: number, y: number): { x: number; y: number }
  /** Comes off Ember where it shows and goes on by itself for `ms`; `step` gets 0–1 and the pose it left with. */
  leave(
    ms: number,
    step: (k: number, start: Pose) => void,
    options?: { from?: number; how?: Order; bit?: Bit }
  ): void
}

export interface Gears {
  readonly all: readonly Gear[]
  /** Places in sprite pixels from Ember's top left corner; the pivot from the picture's. */
  add(name: GearName, at: { x: number; y: number; pivotX: number; pivotY: number; front?: boolean }): Gear
  /** Moves the ones that left, and the dissolving ones, on by `ms`. */
  step(ms: number): void
  /** All of them, worn or not, crumble within 180 ms. */
  dissolve(): void
  /** All gone at once. */
  clear(): void
}

/** Each pixel fades over this much of the way. */
const fade = 0.2
/** A pixel that was at least this far in and now isn't flies off as a particle. */
const bitAt = 0.1
const bitChance = 0.3
const dissolveMs = 180

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

interface Going {
  ms: number
  elapsed: number
  step: (k: number, start: Pose) => void
  start: Pose
  from: number
  bit: Bit
}

interface Dissolving {
  elapsed: number
  from: number
}

export function createGears(options: {
  body: Body
  effects: Effects
  unit(): number
  random?: () => number
}): Gears {
  const { body, effects } = options
  const random = options.random ?? Math.random
  const all: Gear[] = []
  const going = new Map<Gear, Going>()
  const dissolving = new Map<Gear, Dissolving>()

  function remove(gear: Gear): void {
    const at = all.indexOf(gear)
    if (at >= 0) all.splice(at, 1)
    going.delete(gear)
    dissolving.delete(gear)
  }

  function create(name: GearName, at: Parameters<Gears['add']>[1]): Gear {
    const picture = pictureOf(name)
    const { width, height } = picture
    const u = options.unit()
    const turn = new Float32Array(width * height)
    const cover = new Float32Array(width * height)
    let how: Order = 'up'
    let flipped = false

    /** How far along each pixel's turn comes, from its place in the picture. */
    function turns(): void {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const n = grain[(x * 7 + y * 31) % 256]
          const b =
            how === 'up'
              ? 1 - y / height
              : how === 'down'
                ? y / height
                : how === 'out'
                  ? 1.4 * Math.hypot((x - width / 2) / width, (y - height / 2) / height)
                  : n
          const own = clamp(0.7 * b + 0.3 * n, 0, 1)
          turn[y * width + x] = flipped ? 1 - own : own
        }
      }
    }

    /** Fills `cover` for `amount`; true when it changed. */
    function recover(amount: number): boolean {
      let changed = false
      for (let i = 0; i < cover.length; i++) {
        const next = picture.pixels[i] ? clamp((1.2 * amount - turn[i]) / fade, 0, 1) : 0
        if (next !== cover[i]) {
          cover[i] = next
          changed = true
        }
      }
      return changed
    }

    function arrange(next: Order, flip: boolean): void {
      how = next
      flipped = flip
      turns()
      if (recover(gear.amount)) gear.version++
    }

    const gear: Mutable<Gear> = {
      picture,
      base: { left: at.x * u, top: at.y * u, pivotX: at.pivotX * u, pivotY: at.pivotY * u, unit: u },
      front: at.front ?? false,
      worn: true,
      amount: 0,
      cover,
      version: 0,
      x: 0,
      y: 0,
      r: 0,
      sx: 1,
      sy: 1,
      order(next) {
        arrange(next, false)
      },
      show(amount, bit) {
        const before = gear.amount
        if (amount === before) return
        gear.amount = amount
        if (bit) {
          for (let i = 0; i < cover.length; i++) {
            if (!picture.pixels[i]) continue
            if (1.2 * before - turn[i] >= bitAt && 1.2 * amount - turn[i] < bitAt && random() < bitChance) {
              const at = gear.point((i % width) + 0.5, Math.floor(i / width) + 0.5)
              bit(at.x, at.y)
            }
          }
        }
        if (recover(amount)) gear.version++
      },
      point(x, y) {
        const a = (gear.r * Math.PI) / 180
        const lx = (x * u - gear.base.pivotX) * gear.sx
        const ly = (y * u - gear.base.pivotY) * gear.sy
        const [ox, oy] = gear.worn ? [body.shown.x, body.shown.y] : [-body.shove, 0]
        return {
          x: ox + gear.base.left + gear.base.pivotX + gear.x + lx * Math.cos(a) - ly * Math.sin(a),
          y: oy + gear.base.top + gear.base.pivotY + gear.y + lx * Math.sin(a) + ly * Math.cos(a)
        }
      },
      leave(ms, step, leaving = {}) {
        gear.base.left += body.shown.x
        gear.base.top += body.shown.y
        gear.worn = false
        const next = leaving.how ?? 'grain'
        arrange(next, next !== 'grain')
        dissolving.delete(gear)
        going.set(gear, {
          ms,
          elapsed: 0,
          step,
          start: { x: gear.x, y: gear.y, r: gear.r, sx: gear.sx, sy: gear.sy },
          from: leaving.from ?? 0.45,
          bit: leaving.bit ?? effects.spark
        })
      }
    }
    gear.order('up')
    return gear
  }

  return {
    all,
    add(name, at) {
      const gear = create(name, at)
      all.push(gear)
      return gear
    },
    step(ms) {
      for (const [gear, trip] of [...going]) {
        trip.elapsed += ms
        const k = trip.ms > 0 ? Math.min(1, trip.elapsed / trip.ms) : 1
        trip.step(k, trip.start)
        if (k > trip.from) gear.show(1 - inOut(part(k, trip.from, 1)), trip.bit)
        if (k >= 1) remove(gear)
      }
      for (const [gear, crumble] of [...dissolving]) {
        crumble.elapsed += ms
        const k = Math.min(1, crumble.elapsed / dissolveMs)
        gear.show(Math.min(crumble.from, 1 - k), effects.spark)
        if (k >= 1) remove(gear)
      }
    },
    dissolve() {
      for (const gear of all) {
        if (dissolving.has(gear)) continue
        going.delete(gear)
        dissolving.set(gear, { elapsed: 0, from: gear.amount })
      }
    },
    clear() {
      all.length = 0
      going.clear()
      dissolving.clear()
    }
  }
}
