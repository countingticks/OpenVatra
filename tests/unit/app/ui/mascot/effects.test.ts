import { describe, expect, it } from 'vitest'
import { createBody } from '@app/ui/mascot/body'
import { createEffects, createParticles, type Particles } from '@app/ui/mascot/effects'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** What `draw` paints: the rectangles it fills, in order. */
function paint(particles: Particles, ratio = 1): Rect[] {
  const rects: Rect[] = []
  const context = {
    clearRect: () => {},
    fillRect: (x: number, y: number, width: number, height: number) => rects.push({ x, y, width, height }),
    globalAlpha: 1,
    fillStyle: ''
  }
  particles.draw(context as unknown as CanvasRenderingContext2D, 100, 100, ratio)
  return rects
}

function setup(unit = 3): { effects: ReturnType<typeof createEffects>; particles: Particles } {
  const particles = createParticles()
  const effects = createEffects({
    particles,
    body: createBody(),
    unit: () => unit,
    home: () => ({ x: 0, y: 0 }),
    random: () => 0.5
  })
  return { effects, particles }
}

describe('dust', () => {
  it('raises 3 puffs at 180 px/s', () => {
    const { effects, particles } = setup()

    effects.dust(180)

    expect(particles.count).toBe(3)
  })

  it('raises 13 puffs and 6 sparks at 935 px/s', () => {
    const { effects, particles } = setup()

    effects.dust(935)

    expect(particles.count).toBe(19)
  })

  it('sends every puff to one side when asked', () => {
    const { effects, particles } = setup()
    const feet = 8 * 3

    effects.dust(180, 1)
    particles.step(100)

    const rects = paint(particles)
    expect(rects).toHaveLength(3)
    expect(rects.every((rect) => rect.x + rect.width / 2 > feet)).toBe(true)
  })

  it('rises at a given place instead of at the feet', () => {
    const { effects, particles } = setup()

    effects.dust(180, undefined, { x: 200, y: 0 })

    const rects = paint(particles)
    expect(rects).toHaveLength(3)
    expect(rects.every((rect) => Math.abs(rect.x + rect.width / 2 - 200) < 20)).toBe(true)
  })

  it('goes left and right in turn by default', () => {
    const { effects, particles } = setup()
    const feet = 8 * 3

    effects.dust(180)

    const sides = paint(particles).map((rect) => Math.sign(rect.x + rect.width / 2 - feet))
    expect(sides).toEqual([-1, 1, -1])
  })
})

describe('createEffects', () => {
  it('squashes Ember by the speed it landed with, between 5% and 20%', () => {
    const body = createBody()
    const effects = createEffects({
      particles: createParticles(),
      body,
      unit: () => 3,
      home: () => ({ x: 0, y: 0 })
    })

    effects.land(100)
    expect(body.squash).toBeCloseTo(-0.05, 3)

    effects.land(935)
    expect(body.squash).toBeCloseTo(-0.18, 3)

    effects.land(2000)
    expect(body.squash).toBeCloseTo(-0.2, 3)
  })
})

describe('createParticles', () => {
  it('moves a particle on and removes it at the end of its life', () => {
    const particles = createParticles()
    particles.emit({ x: 0, y: 0, vx: 100, drag: 0, life: 1, width: 4 })

    particles.step(500)
    const [moved] = paint(particles)
    expect(moved.x + moved.width / 2).toBeCloseTo(50, 5)

    particles.step(500)
    expect(paint(particles)).toHaveLength(0)
    expect(particles.count).toBe(0)
  })

  it('drops new particles at 420', () => {
    const particles = createParticles()
    for (let i = 0; i < 420; i++) particles.emit({ x: i, y: 0 })

    particles.emit({ x: 0, y: 0 })

    expect(particles.count).toBe(420)
  })

  it('paints in canvas pixels, scaled by the ratio', () => {
    const particles = createParticles()
    particles.emit({ x: 10, y: 20, width: 4, life: 1 })

    const [rect] = paint(particles, 2)

    expect(rect).toEqual({ x: 16, y: 36, width: 8, height: 8 })
  })
})

describe('smoke', () => {
  it('rises from the place it is raised at', () => {
    const { effects, particles } = setup()

    effects.smoke(30, 40)
    particles.step(100)

    const [puff] = paint(particles)
    expect(puff.x + puff.width / 2).toBeCloseTo(30, 0)
    expect(puff.y + puff.height / 2).toBeLessThan(40)
  })
})

describe('dust where Ember shows', () => {
  it('starts from its feet at the shown place', () => {
    const body = createBody()
    body.shown.x = 100
    const particles = createParticles()
    const effects = createEffects({
      particles,
      body,
      unit: () => 3,
      home: () => ({ x: 0, y: 0 }),
      random: () => 0.5
    })

    effects.dust(180, 1)

    const [puff] = paint(particles)
    expect(puff.x).toBeGreaterThan(100)
  })
})
