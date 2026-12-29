import { describe, expect, it } from 'vitest'
import { createBody, type Body, type Motion } from '@app/ui/mascot/body'
import { createEffects, createParticles } from '@app/ui/mascot/effects'
import { hopBack, pushedBy, skid } from '@app/ui/mascot/push'

function setup(unit: number, shove: number): { body: Body; start(make: typeof skid): Motion } {
  const body = createBody()
  body.shove = shove
  const effects = createEffects({
    particles: createParticles(),
    body,
    unit: () => unit,
    home: () => ({ x: 0, y: 0 }),
    random: () => 0.5
  })
  return { body, start: (make) => make(body, effects, unit, () => 0.5) }
}

/** Plays the motion in 5 ms steps; returns how many ms it took to end. */
function play(motion: Motion): number {
  motion.next()
  let ms = 0
  while (!motion.next(5).done) ms += 5
  return ms + 5
}

describe('pushedBy', () => {
  it.each([
    ['a window 800 wide', 224, 46, 3, 175],
    ['a window 1200 wide, where the panel does not reach it', 224, 258, 3, 0],
    ['a smaller Ember', 224, 46, 2, 176]
  ])('is how far Ember is shoved in %s', (_name, edge, homeLeft, unit, expected) => {
    expect(pushedBy(edge, homeLeft, unit)).toBe(expected)
  })
})

describe('skid', () => {
  it('slides 4.5 sprite pixels further, in 360 ms, and ends upright', () => {
    const { body, start } = setup(3, 175)

    expect(play(start(skid))).toBe(360)

    expect(body.shove).toBeCloseTo(188.5, 5)
    expect(body.r).toBeCloseTo(0, 5)
  })
})

describe('hopBack', () => {
  it.each([
    [188.5, 4, 980],
    [20, 1, 350],
    [-35, 1, 350]
  ])('from %d px it makes %d hops in %d ms, landing with no lift', (from, hops, ms) => {
    const { body, start } = setup(3, from)
    const motion = start(hopBack)
    motion.next()
    let took = 0
    let peaks = 0
    let before = 0
    let rising = false
    for (let done = false; !done;) {
      done = !!motion.next(5).done
      took += 5
      // A hop is a rise followed by a fall: count the tops.
      if (body.lift > before) rising = true
      else if (body.lift < before && rising) {
        peaks++
        rising = false
      }
      before = body.lift
    }

    expect(took).toBe(ms)
    expect(peaks).toBe(hops)
    expect(body.shove).toBe(0)
    expect(body.lift).toBe(0)
  })
})
