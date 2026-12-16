import { describe, expect, it, vi } from 'vitest'
import { createBody, createRunner, type Body, type Motion } from '@app/ui/mascot/body'
import { createEffects, createParticles, type Particles } from '@app/ui/mascot/effects'
import { createHops } from '@app/ui/mascot/hops'
import { pictureOf } from '@app/ui/mascot/gearArt'
import { createGears, type Gears } from '@app/ui/mascot/gears'
import type { World } from '@app/ui/mascot/trip'
import { cutShort, goHome, wayHome, type Way } from '@app/ui/mascot/waysHome'

const world: World = { left: -40, right: 676, wallLeft: -60, wallRight: 720, ceiling: -500, floor: 250 }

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

function setup(): { body: Body; gears: Gears; emitted: () => number; tools: Parameters<typeof goHome>[2] } {
  const body = createBody()
  const particles = fakeParticles()
  const effects = createEffects({
    particles,
    body,
    unit: () => 3,
    home: () => ({ x: 0, y: 0 }),
    random: () => 0.5
  })
  const gears = createGears({ body, effects, unit: () => 3, random: () => 0.5 })
  return {
    body,
    gears,
    emitted: () => particles.emitted,
    tools: { body, effects, gears, world, unit: 3, random: () => 0.5 }
  }
}

/** Steps the motion (and the gears) in 10 ms until it is over (or 20 s); calls `each` after every step with the time so far. */
function play(motion: Motion, each: (ms: number) => void = () => {}, gears?: Gears): number {
  const runner = createRunner()
  runner.run(motion)
  let ms = 0
  while (runner.busy && ms < 20_000) {
    runner.step(10)
    gears?.step(10)
    ms += 10
    each(ms)
  }
  return ms
}

describe('wayHome', () => {
  it.each<[string, { x: number; y: number; speed: number; outside: boolean }, Way]>([
    ['near and slow', { x: 30, y: -30, speed: 100, outside: false }, 'near'],
    ['near and fast', { x: 30, y: -30, speed: 900, outside: false }, 'plane'],
    ['high above the box', { x: 200, y: -190, speed: 0, outside: false }, 'chute'],
    ['above the box, not high enough', { x: 200, y: -110, speed: 0, outside: false }, 'skate'],
    ['high above the box, thrown fast', { x: 200, y: -190, speed: 900, outside: false }, 'plane'],
    ['a little above the box', { x: 200, y: -100, speed: 0, outside: false }, 'skate'],
    ['just at the box edge', { x: 200, y: -6, speed: 0, outside: false }, 'balloon'],
    ['under the box edge', { x: 200, y: 100, speed: 0, outside: false }, 'balloon'],
    ['far below, just past the line', { x: 200, y: 151, speed: 0, outside: false }, 'rocket'],
    ['far below, on the line', { x: 200, y: 150, speed: 0, outside: false }, 'balloon'],
    ['outside, near', { x: 30, y: -30, speed: 100, outside: true }, 'match'],
    ['outside, far and fast', { x: 400, y: -300, speed: 2000, outside: true }, 'match']
  ])('%s', (_name, drop, way) => {
    expect(wayHome(drop)).toBe(way)
  })
})

describe('goHome', () => {
  it('springs a near drop back, past home and back', () => {
    const { body, tools } = setup()
    body.x = 40
    let at210 = NaN

    const ms = play(goHome('near', { vx: 0, vy: 0 }, tools), (t) => {
      if (t === 210) at210 = body.x
    })

    expect(Math.abs(at210 + 4.0)).toBeLessThanOrEqual(0.1)
    expect(ms).toBe(420)
    expect(body.x).toBe(0)
  })

  it('goes out in smoke, is struck alight by a match at home and is whole at the end', () => {
    const { body, gears, emitted, tools } = setup()
    body.x = 300
    body.y = -100
    body.shown.x = 300
    body.shown.y = -100
    const seen = {
      goneAt480: 0,
      at650: { x: NaN, shown: NaN, rise: NaN, front: false },
      at1750: { x: NaN, rise: NaN, front: false },
      riseAt2520: NaN
    }

    const ms = play(
      goHome('match', { vx: 0, vy: 0 }, tools),
      (t) => {
        if (t === 480) seen.goneAt480 = body.gone
        if (t === 650) {
          seen.at650 = {
            x: body.x,
            shown: body.shown.x,
            rise: body.rise,
            front: gears.all[0]?.front ?? false
          }
        }
        if (t === 1750) seen.at1750 = { x: body.x, rise: body.rise, front: gears.all[0]?.front ?? false }
        if (t === 2520) seen.riseAt2520 = body.rise
      },
      gears
    )

    expect(seen.goneAt480).toBeGreaterThan(1)
    expect(seen.at650).toEqual({ x: 0, shown: 0, rise: 0, front: true })
    expect(seen.at1750).toEqual({ x: 0, rise: 0, front: true })
    expect(seen.riseAt2520).toBe(1)
    expect(Math.abs(ms - 2640)).toBeLessThanOrEqual(10)
    expect(emitted()).toBeGreaterThanOrEqual(28)
    expect(body.rise).toBe(1)
    expect(body.gone).toBe(0)
    expect(gears.all).toHaveLength(1)
    for (let left = 0; left < 890; left += 10) gears.step(10)
    expect(gears.all).toHaveLength(0)
  })

  it.each<Way>(['near', 'chute', 'plane', 'balloon', 'match', 'rocket', 'skate'])(
    '%s ends whole, at home, with the eyes open',
    (way) => {
      const { body, gears, tools } = setup()
      body.x = 200
      body.y = -80
      body.r = 5
      body.lean = 1

      play(goHome(way, { vx: 100, vy: 0 }, tools), undefined, gears)

      expect(body).toMatchObject({
        x: 0,
        y: 0,
        r: 0,
        gone: 0,
        rise: 1,
        shut: false,
        quiet: false,
        lean: 0,
        eyes: null
      })
    }
  )

  it('comes down on a parachute that crumbles after it landed', () => {
    const { body, gears, tools } = setup()
    body.x = 200
    body.y = -190
    let lowest = -Infinity

    const ms = play(
      goHome('chute', { vx: 0, vy: 0 }, tools),
      () => {
        lowest = Math.max(lowest, body.y)
      },
      gears
    )

    expect(Math.abs(ms - 2210)).toBeLessThanOrEqual(20)
    expect(lowest).toBeLessThanOrEqual(0)
    expect(gears.all).toHaveLength(1)
    for (let left = 0; left < 1060; left += 10) gears.step(10)
    expect(gears.all).toHaveLength(0)
  })

  it('hangs longer from further out, and drifts sideways slowly', () => {
    const { body, gears, tools } = setup()
    body.x = 700
    body.y = -190
    let before = body.x
    let fastest = 0

    const ms = play(
      goHome('chute', { vx: 0, vy: 0 }, tools),
      () => {
        fastest = Math.max(fastest, Math.abs(body.x - before))
        before = body.x
      },
      gears
    )

    expect(Math.abs(ms - 4180)).toBeLessThanOrEqual(20)
    expect(ms).toBeGreaterThan(2210)
    expect(fastest).toBeLessThanOrEqual(2.8)
  })
})

describe('rocket', () => {
  it('builds for 900 ms, lifts to -150 and is over after 3340 ms', () => {
    const { body, gears, tools } = setup()
    body.x = 300
    body.y = 200
    let yAt900 = NaN
    let yAt1950 = NaN
    let least = Infinity

    const ms = play(
      goHome('rocket', { vx: 0, vy: 0 }, tools),
      (t) => {
        if (t === 900) yAt900 = body.y
        if (t === 1950) yAt1950 = body.y
        least = Math.min(least, body.y)
      },
      gears
    )

    expect(Math.abs(ms - 3340)).toBeLessThanOrEqual(10)
    expect(yAt900).toBe(200)
    expect(Math.abs(yAt1950 + 150)).toBeLessThanOrEqual(1)
    expect(least).toBeGreaterThanOrEqual(-150)
  })

  it('stops lower under a low ceiling', () => {
    const { body, gears, tools } = setup()
    body.x = 300
    body.y = 200
    tools.world = { ...world, ceiling: -200 }
    let least = Infinity

    play(
      goHome('rocket', { vx: 0, vy: 0 }, tools),
      () => {
        least = Math.min(least, body.y)
      },
      gears
    )

    expect(Math.abs(least + 104)).toBeLessThanOrEqual(1)
  })

  it('keeps its gear for 1040 ms after the trip and loses it by 1070', () => {
    const { body, gears, tools } = setup()
    body.x = 300
    body.y = 200
    play(goHome('rocket', { vx: 0, vy: 0 }, tools), undefined, gears)
    expect(gears.all).toHaveLength(1)

    for (let ms = 0; ms < 1040; ms += 10) gears.step(10)
    expect(gears.all).toHaveLength(1)

    for (let ms = 0; ms < 30; ms += 10) gears.step(10)
    expect(gears.all).toHaveLength(0)
  })
})

describe('paper plane', () => {
  it('flies a loop for 2300 ms and is over after 2520 ms', () => {
    const { body, gears, tools } = setup()
    body.x = 100
    body.y = -60
    let least = Infinity
    let most = -Infinity
    let highest = 0

    const ms = play(
      goHome('plane', { vx: 1500, vy: -700 }, tools),
      () => {
        least = Math.min(least, body.x)
        most = Math.max(most, body.x)
        highest = Math.min(highest, body.y)
      },
      gears
    )

    expect(Math.abs(ms - 2520)).toBeLessThanOrEqual(10)
    expect(least).toBeGreaterThanOrEqual(-55)
    expect(most).toBeLessThanOrEqual(318)
    expect(Math.abs(highest + 187)).toBeLessThanOrEqual(2)
  })

  it('points left first when thrown to the left, and stays inside the window', () => {
    const { body, gears, tools } = setup()
    body.x = 500
    body.y = -60
    let least = Infinity
    let most = -Infinity
    let first = NaN

    play(
      goHome('plane', { vx: -1500, vy: -700 }, tools),
      () => {
        least = Math.min(least, body.x)
        most = Math.max(most, body.x)
        if (Number.isNaN(first) && gears.all.length > 0) first = gears.all[0].sx
      },
      gears
    )

    expect(first).toBeLessThan(0)
    expect(least).toBeGreaterThanOrEqual(-2)
    expect(most).toBeLessThanOrEqual(502)
  })

  it('keeps 30 px from the wall and the floor when thrown towards them', () => {
    const { body, gears, tools } = setup()
    body.x = 300
    body.y = 200
    let lowest = -Infinity
    let furthest = -Infinity

    play(
      goHome('plane', { vx: 1500, vy: 700 }, tools),
      () => {
        lowest = Math.max(lowest, body.y)
        furthest = Math.max(furthest, body.x)
      },
      gears
    )

    expect(lowest).toBeLessThanOrEqual(200)
    expect(furthest).toBeLessThanOrEqual(690)
  })
})

describe('skateboard', () => {
  const rest = { vx: 0, vy: 0 }

  it('falls, rolls in, rides over the ollie and is over after 2500 ms', () => {
    const { body, gears, tools } = setup()
    body.x = 300
    body.y = -40
    let highest = 0

    const ms = play(
      goHome('skate', rest, tools),
      (t) => {
        if (t >= 800 && t <= 1950) highest = Math.min(highest, body.y)
      },
      gears
    )

    expect(Math.abs(ms - 2500)).toBeLessThanOrEqual(20)
    expect(Math.abs(highest + 43)).toBeLessThanOrEqual(1)
  })

  it('rides without an ollie from 150', () => {
    const { body, gears, tools } = setup()
    body.x = 150
    body.y = -40
    let least = Infinity
    let most = -Infinity

    play(
      goHome('skate', rest, tools),
      (t) => {
        if (t < 800 || t > 1650) return
        least = Math.min(least, body.y)
        most = Math.max(most, body.y)
      },
      gears
    )

    expect(least).toBeGreaterThanOrEqual(-10)
    expect(most).toBeLessThanOrEqual(-8)
  })

  it('takes the rocket when it falls beside the box', () => {
    const { body, gears, tools } = setup()
    body.x = 700
    body.y = -40
    let deepest = -Infinity
    const seen = { rocket: false, board: false }
    const rocketPicture = pictureOf('rocket')
    const boardPicture = pictureOf('board')

    play(
      goHome('skate', rest, tools),
      () => {
        deepest = Math.max(deepest, body.y)
        for (const gear of gears.all) {
          if (gear.picture === rocketPicture) seen.rocket = true
          if (gear.picture === boardPicture) seen.board = true
        }
      },
      gears
    )

    expect(deepest).toBe(250)
    expect(seen).toEqual({ rocket: true, board: false })
    expect(body).toMatchObject({ x: 0, y: 0 })
  })

  it('has the board come in from the left when it landed left of home', () => {
    const { body, gears, tools } = setup()
    body.x = -30
    body.y = -60
    let first = NaN

    play(
      goHome('skate', rest, tools),
      () => {
        if (Number.isNaN(first) && gears.all.length > 0 && gears.all[0].amount > 0) first = gears.all[0].x
      },
      gears
    )

    expect(first).toBeLessThan(0)
  })

  it('bounces off the window side and never passes it', () => {
    const { body, gears, tools } = setup()
    body.x = 100
    body.y = -60
    let furthest = -Infinity

    play(
      goHome('skate', { vx: 1500, vy: -700 }, tools),
      () => {
        furthest = Math.max(furthest, body.x)
      },
      gears
    )

    expect(furthest).toBe(720)
  })
})

describe('balloon', () => {
  const rest = { vx: 0, vy: 0 }

  it.each<[string, number, number, number]>([
    ['a middle way', 200, 100, 3960],
    ['the shortest float', 60, 20, 3580],
    ['the longest float', 760, 150, 5580]
  ])('floats home from %s and takes %d ms', (_name, x, y, expected) => {
    const { body, gears, tools } = setup()
    body.x = x
    body.y = y

    const ms = play(goHome('balloon', rest, tools), undefined, gears)

    expect(Math.abs(ms - expected)).toBeLessThanOrEqual(20)
  })

  it('has two gears while it floats, and both are gone 1000 ms after the trip', () => {
    const { body, gears, tools } = setup()
    body.x = 200
    body.y = 100
    let floating = 0

    play(
      goHome('balloon', rest, tools),
      (ms) => {
        if (ms === 2000) floating = gears.all.length
      },
      gears
    )

    expect(floating).toBe(2)
    for (let ms = 0; ms < 1000; ms += 10) gears.step(10)
    expect(gears.all).toHaveLength(0)
  })
})

describe('cutShort', () => {
  it('is at home after 260 ms and has its whole face at once', () => {
    const { body } = setup()
    body.x = body.shown.x = 300
    body.y = body.shown.y = 100
    body.shut = true
    body.gone = 0.5
    body.rise = 0.2
    body.quiet = true

    const motion = cutShort(body)
    motion.next()
    expect(body).toMatchObject({ shut: false, quiet: false, gone: 0, rise: 1, eyes: null })

    const ms = play(motion)

    expect(ms).toBeLessThanOrEqual(270)
    expect(body.x).toBe(0)
    expect(body.y).toBe(0)
  })
})

describe('trail', () => {
  function trailed(vx: number, steps: number): number {
    const body = createBody()
    const particles = fakeParticles()
    const effects = createEffects({
      particles,
      body,
      unit: () => 3,
      home: () => ({ x: 0, y: 0 }),
      random: () => 0.5
    })
    for (let i = 0; i < steps; i++) effects.trail(10, vx, 0)
    return particles.emitted
  }

  it('emits nothing at 200 px/s', () => {
    expect(trailed(200, 100)).toBe(0)
  })

  it('emits about 31 particles in a second at 1000 px/s', () => {
    expect(Math.abs(trailed(1000, 100) - 31)).toBeLessThanOrEqual(1)
  })
})

describe('trail with hops', () => {
  function trailedBy(quiet: boolean): number {
    const element = document.createElement('canvas')
    const mover = document.createElement('div')
    const particles = fakeParticles()
    const hops = createHops({ element, mover, home: mover, layer: () => null, particles, unit: () => 3 })
    hops.away = true
    hops.body.quiet = quiet
    for (let i = 0; i < 30; i++) {
      hops.body.x += 10
      hops.step(10)
    }
    return particles.emitted
  }

  it('leaves a trail when it moves fast', () => {
    expect(trailedBy(false)).toBeGreaterThan(0)
  })

  it('leaves none when something carries it', () => {
    expect(trailedBy(true)).toBe(0)
  })
})

describe('squash on a trip', () => {
  it('fades after a landing: close to 0 220 ms later', () => {
    const element = document.createElement('canvas')
    const mover = document.createElement('div')
    // A gear that left is put in the home, in front of the mover.
    const home = document.createElement('div')
    home.append(mover)
    const hops = createHops({
      element,
      mover,
      home,
      layer: () => null,
      particles: createParticles(),
      unit: () => 3
    })
    hops.body.x = 200
    hops.body.y = 200
    hops.run(
      goHome(
        'rocket',
        { vx: 0, vy: 0 },
        { body: hops.body, effects: hops.effects, gears: hops.gears, world, unit: 3 }
      )
    )

    // The rocket lands at 3100 ms and squashes at once.
    let squashAtLanding = 0
    for (let ms = 10; ms <= 3330; ms += 10) {
      hops.step(10)
      if (ms === 3110) squashAtLanding = hops.body.squash
    }

    expect(squashAtLanding).toBeLessThan(-0.05)
    expect(Math.abs(hops.body.squash)).toBeLessThan(0.01)
  })
})
