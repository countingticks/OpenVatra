import { describe, expect, it, vi } from 'vitest'
import { createBody, type Body } from '@app/ui/mascot/body'
import { createEffects, type Particles } from '@app/ui/mascot/effects'
import { createGears, type Gear, type Gears } from '@app/ui/mascot/gears'

/** What `emit` was asked for, instead of real particles. */
function fakeParticles(): Particles & { emitted: number } {
  const fake = {
    emitted: 0,
    count: 0,
    emit() {
      fake.emitted++
    },
    step: vi.fn(),
    draw: vi.fn(),
    clear: vi.fn()
  }
  return fake
}

function setup(random: () => number = () => 0.5): { body: Body; gears: Gears; sparks: () => number } {
  const body = createBody()
  const particles = fakeParticles()
  const effects = createEffects({ particles, body, unit: () => 3, home: () => ({ x: 0, y: 0 }), random })
  return {
    body,
    gears: createGears({ body, effects, unit: () => 3, random }),
    sparks: () => particles.emitted
  }
}

const chuteAt = { x: -5, y: -15, pivotX: 12.5, pivotY: 19 }

/** The cover of the filled pixels of one row of the gear's picture. */
function row(gear: Gear, y: number): number[] {
  const { width, pixels } = gear.picture
  return Array.from({ length: width }, (_, x) => x)
    .filter((x) => pixels[y * width + x] !== null)
    .map((x) => gear.cover[y * width + x])
}

describe('show', () => {
  it('builds from the ground up and falls from the top down, and is whole at 1', () => {
    const { gears } = setup()
    const gear = gears.add('chute', chuteAt)

    gear.show(0.5)

    expect(row(gear, 19)).toEqual([1])
    expect(row(gear, 1).every((cover) => cover === 0)).toBe(true)
    expect(row(gear, 2).every((cover) => cover === 0)).toBe(true)

    gear.order('down')

    expect(row(gear, 19)).toEqual([0])
    expect(row(gear, 1).every((cover) => cover === 1)).toBe(true)
    expect(row(gear, 2).every((cover) => cover === 1)).toBe(true)

    gear.show(1)

    const { pixels } = gear.picture
    pixels.forEach((ink, i) => expect(gear.cover[i]).toBe(ink ? 1 : 0))
  })

  it('sends a pixel off as a particle only by chance', () => {
    const lucky = setup(() => 0.1)
    const first = lucky.gears.add('chute', chuteAt)
    first.show(1)
    const flown = vi.fn()
    first.show(0, flown)

    const unlucky = setup(() => 0.5)
    const second = unlucky.gears.add('chute', chuteAt)
    second.show(1)
    const stayed = vi.fn()
    second.show(0, stayed)

    expect(flown).toHaveBeenCalledTimes(206)
    expect(stayed).not.toHaveBeenCalled()
  })

  it('changes nothing when shown the same amount again', () => {
    const { gears } = setup()
    const gear = gears.add('chute', chuteAt)

    gear.show(0.5)
    const version = gear.version
    gear.show(0.5)

    expect(version).toBeGreaterThan(0)
    expect(gear.version).toBe(version)
  })
})

describe('point', () => {
  it('follows the pivot, the turn and Ember while it is worn', () => {
    const { body, gears } = setup()
    const gear = gears.add('chute', chuteAt)

    expect(gear.point(12.5, 19)).toEqual({ x: 22.5, y: 12 })

    gear.r = 90
    const turned = gear.point(13.5, 19)
    expect(turned.x).toBeCloseTo(22.5)
    expect(turned.y).toBeCloseTo(15)

    body.shown.x = 100
    body.shown.y = -50
    const moved = gear.point(13.5, 19)
    expect(moved.x).toBeCloseTo(122.5)
    expect(moved.y).toBeCloseTo(-35)
  })

  it('stays where it left, and does not move with the push', () => {
    const { body, gears } = setup()
    const gear = gears.add('chute', chuteAt)
    body.shown.x = 100
    body.shown.y = -50
    gear.leave(500, () => {})
    const left = gear.point(12.5, 19)

    body.shown.x = 0
    body.shown.y = 0
    expect(gear.point(12.5, 19)).toEqual(left)

    body.shove = 40
    expect(gear.point(12.5, 19).x).toBe(left.x - 40)
  })
})

describe('leave', () => {
  it('is out after its time, not before, and keeps its amount until `from`', () => {
    const { gears } = setup()
    const gear = gears.add('chute', chuteAt)
    gear.show(1)
    const seen: number[] = []
    gear.leave(1250, (k) => seen.push(k))

    for (let ms = 10; ms <= 1240; ms += 10) {
      gears.step(10)
      if (ms === 440) expect(gear.amount).toBe(1)
    }
    expect(gears.all).toContain(gear)
    expect(gear.amount).toBeLessThan(1)

    gears.step(10)

    expect(gears.all).not.toContain(gear)
    expect(seen.at(-1)).toBe(1)
    expect(gear.worn).toBe(false)
  })
})

describe('dissolve', () => {
  it.each([0, 90])(
    'takes a worn and a leaving gear away within 180 ms (called again after %i ms)',
    (again) => {
      const { gears } = setup()
      const worn = gears.add('chute', chuteAt)
      const leaving = gears.add('chute', chuteAt)
      worn.show(1)
      leaving.show(1)
      leaving.leave(1250, () => {})

      gears.dissolve()
      for (let ms = 10; ms <= 180; ms += 10) {
        gears.step(10)
        if (ms === again) gears.dissolve()
      }

      expect(gears.all).toHaveLength(0)
    }
  )
})
