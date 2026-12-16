// Ember's ways home after it was let go: plain functions over time, like the cheer. They move the body's wanted
// place (x, y, r) and face; the component makes `shown` follow.
import { out, over, type Body, type Motion } from './body'
import { balloon } from './balloon'
import { match } from './match'
import { paperPlane } from './paperPlane'
import { parachute } from './parachute'
import { rocket } from './rocket'
import { skateboard } from './skateboard'
import type { Tools } from './trip'

export type Way = 'near' | 'match' | 'plane' | 'chute' | 'rocket' | 'skate' | 'balloon'

export function wayHome(drop: { x: number; y: number; speed: number; outside: boolean }): Way {
  if (drop.outside) return 'match'
  if (Math.hypot(drop.x, drop.y) < 56 && drop.speed < 900) return 'near'
  if (drop.speed >= 900) return 'plane'
  if (drop.y < -110) return 'chute'
  if (drop.y < -6) return 'skate'
  if (drop.y > 150) return 'rocket'
  return 'balloon'
}

export function goHome(way: Way, from: { vx: number; vy: number }, tools: Tools): Motion {
  const { body } = tools
  function* run(): Motion {
    if (way === 'near') yield* near(tools)
    else if (way === 'match') yield* match(tools)
    else if (way === 'chute') yield* parachute(tools)
    else if (way === 'plane') yield* paperPlane(from, tools)
    else if (way === 'rocket') yield* rocket(tools)
    else if (way === 'skate') yield* skateboard(from, tools)
    else yield* balloon(tools)
    body.x = 0
    body.y = 0
    body.r = 0
    body.gone = 0
    body.rise = 1
    body.shut = false
    body.quiet = false
    body.lean = 0
    body.eyes = null
  }
  return run()
}

/** Straight home within 260 ms, from wherever it is. */
export function* cutShort(body: Body): Motion {
  // From where it shows, and with no lag: this is the one motion that has to be over in time.
  const { x, y, r } = body.shown
  body.shut = false
  body.quiet = false
  body.lean = 0
  body.gone = 0
  body.rise = 1
  body.eyes = null
  yield* over(260, (k) => {
    const rest = 1 - out(k)
    body.x = body.shown.x = x * rest
    body.y = body.shown.y = y * rest
    body.r = body.shown.r = r * rest
  })
  body.x = body.y = body.r = 0
  body.shown.x = body.shown.y = body.shown.r = 0
}

function* near({ body }: Tools): Motion {
  const { x, y, r } = body
  yield* over(420, (k) => {
    const e = 1 - Math.cos(2 * Math.PI * k) * Math.exp(-4.6 * k)
    body.x = x * (1 - e)
    body.y = y * (1 - e)
    body.r = r * (1 - out(k))
  })
}
