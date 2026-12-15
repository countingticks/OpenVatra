import { describe, expect, it } from 'vitest'
import { createBody, createRunner, type Body, type Motion } from '@app/ui/mascot/body'
import { cheer } from '@app/ui/mascot/cheer'
import { createEffects, createParticles, type Particles } from '@app/ui/mascot/effects'

interface Setup {
  body: Body
  motion: Motion
  particles: Particles
}

/** A cheer on real effects, not started yet when `start` is false. */
function setup(unit: number, start = true): Setup {
  const body = createBody()
  const particles = createParticles()
  const random = (): number => 0.5
  const effects = createEffects({ particles, body, unit: () => unit, home: () => ({ x: 0, y: 0 }), random })
  const motion = cheer(body, effects, unit, random)
  if (start) motion.next()
  return { body, motion, particles }
}

/** Moves the motion on to `ms` in 5 ms steps; says whether it is over. */
function play(motion: Motion, from: number, to: number): boolean {
  for (let at = from; at < to; at += 5) if (motion.next(5).done) return true
  return false
}

describe('cheer', () => {
  it('crouches, hops twice, and is over at 780 ms', () => {
    const { body, motion } = setup(3)

    expect(play(motion, 0, 110)).toBe(false)
    expect(body.squash).toBeCloseTo(-0.12, 5)

    play(motion, 110, 310)
    expect(body.lift).toBeCloseTo(16.5, 5)

    play(motion, 310, 510)
    expect(body.lift).toBe(0)

    play(motion, 510, 645)
    expect(body.lift).toBeCloseTo(6.6, 5)

    expect(play(motion, 645, 775)).toBe(false)
    expect(play(motion, 775, 780)).toBe(true)
  })

  it('hops lower at a smaller unit', () => {
    const { body, motion } = setup(2)

    play(motion, 0, 310)

    expect(body.lift).toBeCloseTo(11, 5)
  })

  it('raises dust and sparks when it leaves and when it lands', () => {
    const { motion, particles } = setup(3)

    play(motion, 0, 105)
    expect(particles.count).toBe(0)

    play(motion, 105, 110)
    // dust(180): 3 puffs, and 7 sparks from the feet.
    expect(particles.count).toBe(10)
  })

  it('raises dust again where each hop comes down, and squashes', () => {
    const { body, motion, particles } = setup(3)
    play(motion, 0, 505)
    particles.clear()

    play(motion, 505, 510)

    // 5.5 × 170 = 935 px/s: 13 puffs and 6 sparks.
    expect(particles.count).toBe(19)
    expect(body.squash).toBeCloseTo(-0.18, 3)
  })
})

describe('createRunner', () => {
  function* counting(into: { total: number }): Motion {
    for (;;) into.total += yield
  }

  it('refuses a second motion while one runs, and takes one after it ended', () => {
    const runner = createRunner()
    const short = setup(3, false)

    expect(runner.run(short.motion)).toBe(true)
    expect(runner.busy).toBe(true)
    expect(runner.run(counting({ total: 0 }))).toBe(false)

    for (let i = 0; i < 200; i++) runner.step(5)

    expect(runner.busy).toBe(false)
    expect(runner.run(counting({ total: 0 }))).toBe(true)
  })

  it('counts at most 50 ms of a step, so a paused window does not skip a motion', () => {
    const runner = createRunner()
    const seen = { total: 0 }
    runner.run(counting(seen))

    runner.step(1000)

    expect(seen.total).toBe(50)
  })

  it('stops a motion', () => {
    const runner = createRunner()
    runner.run(counting({ total: 0 }))

    runner.stop()

    expect(runner.busy).toBe(false)
  })
})
