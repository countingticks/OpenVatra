import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBody } from '@app/ui/mascot/body'
import { createEffects, type Particles } from '@app/ui/mascot/effects'
import { createGearView } from '@app/ui/mascot/gearView'
import { createGears } from '@app/ui/mascot/gears'
import { createHops } from '@app/ui/mascot/hops'
import { fakeCanvas } from '../../../fakeCanvas'

let canvas: ReturnType<typeof fakeCanvas>

beforeEach(() => {
  canvas = fakeCanvas()
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** Nothing drawn, nothing alive: only what `emit` was asked for is counted. */
function fakeParticles(): Particles {
  return { count: 0, emit: vi.fn(), step: vi.fn(), draw: vi.fn(), clear: vi.fn() }
}

/** home > mover > Ember's canvas, as Ember.tsx makes them. */
function page(): { home: HTMLElement; mover: HTMLElement; ember: HTMLCanvasElement } {
  const home = document.createElement('div')
  const mover = document.createElement('div')
  const ember = document.createElement('canvas')
  mover.append(ember)
  home.append(mover)
  document.body.append(home)
  return { home, mover, ember }
}

function setup(): ReturnType<typeof page> & {
  gears: ReturnType<typeof createGears>
  view: ReturnType<typeof createGearView>
} {
  const elements = page()
  const body = createBody()
  const effects = createEffects({
    particles: fakeParticles(),
    body,
    unit: () => 3,
    home: () => ({ x: 0, y: 0 }),
    random: () => 0.5
  })
  return {
    ...elements,
    gears: createGears({ body, effects, unit: () => 3 }),
    view: createGearView({ mover: elements.mover, home: elements.home })
  }
}

const at = { x: -5, y: -15, pivotX: 12.5, pivotY: 19 }

describe('createGearView', () => {
  it('shows a worn gear around Ember, one that left behind it, and none that is not listed', () => {
    const { home, mover, ember, gears, view } = setup()
    const behind = gears.add('chute', at)
    gears.add('chute', { ...at, front: true })

    view.draw(gears.all)

    const [back, middle, front] = Array.from(mover.children)
    expect(middle).toBe(ember)
    expect(mover.children).toHaveLength(3)

    behind.leave(500, () => {})
    view.draw(gears.all)

    expect(Array.from(home.children)).toEqual([back, mover])
    expect(Array.from(mover.children)).toEqual([ember, front])

    view.draw([])

    expect(Array.from(home.children)).toEqual([mover])
    expect(Array.from(mover.children)).toEqual([ember])
  })

  it('puts the pixels on a canvas only when the gear changed', () => {
    const { mover, ember, gears, view } = setup()
    const gear = gears.add('chute', at)
    gear.show(0.5)

    view.draw(gears.all)
    view.draw(gears.all)
    const drawn = Array.from(mover.children).find((child) => child !== ember) as HTMLCanvasElement
    expect(canvas.draws(drawn)).toBe(1)

    gear.show(1)
    view.draw(gears.all)

    expect(canvas.draws(drawn)).toBe(2)
  })

  it('hides its canvas from the screen reader and lets the pointer through', () => {
    const { mover, ember, gears, view } = setup()
    gears.add('chute', at)

    view.draw(gears.all)

    const drawn = Array.from(mover.children).find((child) => child !== ember) as HTMLCanvasElement
    expect(drawn.getAttribute('aria-hidden')).toBe('true')
    expect(drawn.style.pointerEvents).toBe('none')
    expect(drawn.hasAttribute('role')).toBe(false)
  })
})

describe('hops with gear', () => {
  function made(): { hops: ReturnType<typeof createHops>; mover: HTMLElement; home: HTMLElement } {
    const { home, mover, ember } = page()
    const hops = createHops({
      element: ember,
      mover,
      home,
      layer: () => null,
      particles: fakeParticles(),
      unit: () => 3
    })
    return { hops, mover, home }
  }

  it('asks for frames while a gear leaves, and not after it is gone', () => {
    const { hops } = made()
    const gear = hops.gears.add('chute', at)
    gear.show(1)
    gear.leave(100, () => {})

    expect(hops.step(10)).toBe(true)
    for (let ms = 20; ms < 100; ms += 10) hops.step(10)
    expect(hops.step(10)).toBe(false)
    expect(hops.gears.all).toHaveLength(0)
  })

  it('removes every gear canvas but Ember at rest', () => {
    const { hops, home } = made()
    hops.gears.add('chute', at)
    hops.gears.add('balloon', at).leave(500, () => {})
    hops.step(10)
    expect(home.querySelectorAll('canvas')).toHaveLength(3)

    hops.rest()

    expect(home.querySelectorAll('canvas')).toHaveLength(1)
    expect(hops.gears.all).toHaveLength(0)
  })

  it('leaves the gear alone when a motion is cancelled', () => {
    const { hops, home } = made()
    hops.gears.add('chute', at)
    hops.step(10)

    hops.cancel()

    expect(home.querySelectorAll('canvas')).toHaveLength(2)
  })
})
