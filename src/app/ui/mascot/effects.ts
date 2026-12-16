// Dust and sparks around Ember: a small particle system and the effects built on it. No DOM besides the context
// that `draw` paints on; the component steps it on every screen frame.
import { clamp, type Body } from './body'

/** The colours a particle can pass through, by letter (the same in both themes). */
export type Ink = 'W' | 'Y' | 'O' | 'E' | 'R' | 'd' | 'g' | 'q' | 'k' | 'p' | 'b' | 'm' | 'n'

export interface Particle {
  /** px */
  x: number
  y: number
  /** px/s */
  vx: number
  vy: number
  /** px/s² */
  ay: number
  /** 1/s */
  drag: number
  /** s */
  life: number
  /** px */
  width: number
  /** px; 0: as high as wide */
  height: number
  grow: number
  alpha: number
  inks: readonly Ink[]
}

export interface Particles {
  readonly count: number
  emit(particle: Partial<Particle> & { x: number; y: number }): void
  step(ms: number): void
  /** Clears the canvas (`width` × `height` canvas pixels) and paints the particles, `ratio` canvas pixels per CSS px. */
  draw(context: CanvasRenderingContext2D, width: number, height: number, ratio: number): void
  clear(): void
}

export const inkColors: Record<Ink, readonly [number, number, number]> = {
  W: [0xfb, 0xe2, 0xa0],
  Y: [0xf0, 0xb6, 0x4a],
  O: [0xee, 0x8a, 0x1e],
  E: [0xb8, 0x40, 0x2a],
  R: [0x7a, 0x24, 0x18],
  d: [0x71, 0x71, 0x7a],
  g: [0xa1, 0xa1, 0xaa],
  q: [0xc6, 0xc6, 0xce],
  k: [0x52, 0x52, 0x5b],
  p: [0xe4, 0xe4, 0xe7],
  b: [0x5b, 0x8d, 0xb8],
  m: [0xa8, 0x71, 0x3c],
  n: [0x7c, 0x4f, 0x27]
}

/** More than this many and new ones are dropped, so a burst can't pile up. */
const mostParticles = 420

interface Live extends Particle {
  age: number
}

/** The colour `k` (0–1) of the way along `inks`, as a CSS colour. */
function blend(inks: readonly Ink[], k: number): string {
  const position = k * (inks.length - 1)
  const from = Math.min(Math.floor(position), inks.length - 1)
  const to = Math.min(from + 1, inks.length - 1)
  const share = position - from
  const a = inkColors[inks[from]]
  const b = inkColors[inks[to]]
  const channel = (i: number): number => Math.round(a[i] + (b[i] - a[i]) * share)
  return `rgb(${channel(0)} ${channel(1)} ${channel(2)})`
}

export function createParticles(): Particles {
  let live: Live[] = []

  return {
    get count() {
      return live.length
    },
    emit(particle) {
      if (live.length >= mostParticles) return
      live.push({
        vx: 0,
        vy: 0,
        ay: 0,
        drag: 2.5,
        life: 0.6,
        width: 3,
        height: 0,
        grow: 0,
        alpha: 0.9,
        inks: ['g'],
        ...particle,
        age: 0
      })
    },
    step(ms) {
      const t = ms / 1000
      live = live.filter((p) => {
        p.age += t
        if (p.age >= p.life) return false
        const slow = Math.exp(-p.drag * t)
        p.vx *= slow
        p.vy = p.vy * slow + p.ay * t
        p.x += p.vx * t
        p.y += p.vy * t
        return true
      })
    },
    draw(context, width, height, ratio) {
      context.clearRect(0, 0, width, height)
      for (const p of live) {
        const k = p.age / p.life
        const wide = p.width + p.grow * k
        const high = p.height > 0 ? p.height : wide
        context.globalAlpha = p.alpha * Math.min(1, 9 * k) * (1 - k) ** 1.2
        context.fillStyle = blend(p.inks, k)
        context.fillRect((p.x - wide / 2) * ratio, (p.y - high / 2) * ratio, wide * ratio, high * ratio)
      }
      context.globalAlpha = 1
    },
    clear() {
      live = []
    }
  }
}

/** Dust and sparks around Ember. Places are px from its home, the top left corner it has at rest. */
export interface Effects {
  /** `at`: where the puffs rise, px from home; without it, at the feet. */
  dust(speed: number, side?: -1 | 1, at?: { x: number; y: number }): void
  spark(x: number, y: number, particle?: Partial<Particle>): void
  /** Squashes Ember and raises dust, by the speed it came down with (px/s). */
  land(speed: number): void
  /** A puff of smoke at a place, px from home. */
  smoke(x: number, y: number, particle?: Partial<Particle>): void
  /** What a fast move leaves behind, for a step of `ms` at this speed (px/s). */
  trail(ms: number, vx: number, vy: number): void
}

export function createEffects(options: {
  particles: Particles
  body: Body
  /** One sprite pixel in px (Ember's scale). */
  unit(): number
  /** Ember's home in the particles' canvas, in px. */
  home(): { x: number; y: number }
  random?: () => number
}): Effects {
  const { particles, body, unit, home } = options
  const random = options.random ?? Math.random
  const rnd = (a: number, b: number): number => a + random() * (b - a)

  // Trail particles owed from earlier steps, so a slow rate still gets its share.
  let owed = 0

  const effects: Effects = {
    spark(x, y, particle = {}) {
      const at = home()
      particles.emit({
        vx: rnd(-40, 40),
        vy: rnd(-90, -30),
        ay: rnd(-30, 60),
        drag: 2,
        life: rnd(0.4, 0.9),
        width: rnd(2.2, 3.8),
        inks: ['Y', 'O', 'E', 'R', 'd'],
        alpha: 1,
        ...particle,
        x: at.x + x + body.shove,
        y: at.y + y
      })
    },

    dust(speed, side, at) {
      const u = unit()
      const s = u / 3
      // At the feet, which stand 14.5 sprite pixels down, higher by however far Ember is off the ground.
      const footX = at ? at.x : body.shown.x + 8 * u
      const footY = at ? at.y : body.shown.y + 14.5 * u - body.lift
      const puffs = Math.round(clamp(speed / 70, 2, 15))
      for (let i = 0; i < puffs; i++) {
        const d = side ?? (i % 2 === 0 ? -1 : 1)
        effects.spark(footX + d * rnd(4, 15) * s, footY, {
          vx: d * rnd(30, 60 + 0.16 * speed) * s,
          vy: -rnd(4, 34) * s,
          ay: -12,
          drag: 4,
          life: rnd(0.35, 0.8),
          width: rnd(2.2, 4) * s,
          grow: rnd(3, 7) * s,
          inks: ['g', 'q'],
          alpha: 0.85
        })
      }
      if (speed <= 520) return
      for (let i = 0; i < Math.ceil(speed / 170); i++) {
        effects.spark(footX + rnd(-12, 12) * s, footY - 6 * s, {
          vx: rnd(-110, 110) * s,
          vy: rnd(-190, -70) * s,
          ay: 520,
          life: rnd(0.3, 0.6)
        })
      }
    },

    land(speed) {
      body.squash = -clamp(speed / 5200, 0.05, 0.2)
      effects.dust(speed)
    },

    smoke(x, y, particle = {}) {
      const at = home()
      particles.emit({
        vx: rnd(-16, 16),
        vy: rnd(-46, -18),
        drag: 1.4,
        life: rnd(0.7, 1.3),
        width: rnd(2.5, 4),
        grow: rnd(3, 7),
        inks: ['g', 'q'],
        alpha: 0.6,
        ...particle,
        x: at.x + x + body.shove,
        y: at.y + y
      })
    },

    trail(ms, vx, vy) {
      const speed = Math.hypot(vx, vy)
      if (speed < 230) {
        owed = 0
        return
      }
      owed += (clamp(speed / 32, 6, 38) * ms) / 1000
      const u = unit()
      const falling = vy > 380
      for (; owed >= 1; owed--) {
        const x = body.shown.x + 8 * u
        const y = body.shown.y - body.lift + 14.5 * u
        if (falling && random() < 0.4) {
          effects.spark(x + rnd(-8, 8) * u, y - rnd(10, 20) * u, {
            vx: 0,
            vy: vy * 0.25,
            ay: 0,
            drag: 5,
            life: rnd(0.18, 0.32),
            width: 1.4,
            height: rnd(9, 20),
            inks: ['g', 'q'],
            alpha: 0.5
          })
        } else {
          effects.spark(x + rnd(-4, 4) * u, y - rnd(3, 11) * u, {
            vx: vx * 0.22 + rnd(-24, 24),
            vy: vy * 0.22 + rnd(-34, 14),
            life: rnd(0.3, 0.65)
          })
        }
      }
    }
  }
  return effects
}
