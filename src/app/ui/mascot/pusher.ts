// The sidebar's push as Ember lives it: knocked out of the way as the panel shows, it skids, and hops home when the panel
// goes; when the panel is pinned instead, it is home at once. Plain object like hops.ts; the component steps it on every
// screen frame, before the hops.
import type { Hops } from './hops'
import type { Look } from './animation'
import type { Particles } from './effects'
import type { Motion } from './body'
import { hopBack, pushedBy, skid } from './push'

export type PanelPhase = 'floating' | 'docked' | null

export interface Pusher {
  /** The panel's phase; `still` puts Ember where it belongs at once, without motion. */
  set(phase: PanelPhase, still: boolean): void
  /** Moves the push on by `ms`, before the hops step; true while it needs more frames. */
  frame(ms: number): boolean
  /** Pushed away from home (or on its way back): nothing else may take hold of it. */
  readonly pushed: boolean
  /** It looks at the panel; the player's own look waits. */
  readonly looking: boolean
}

/** After a push it looks at the panel this long. */
const lookMs = 1400
const toPanel: Look = [-1, 0]

export function createPusher(options: {
  hops: Hops
  particles: Particles
  unit(): number
  /** The panel's right edge in window px, now. */
  edge(): number
  /** Ember's home, the left side of its picture in window px. */
  homeLeft(): number
  random?: () => number
}): Pusher {
  const { hops, particles, unit, edge, homeLeft } = options
  const random = options.random ?? Math.random
  const { body, effects } = hops

  let still = false
  // The panel floats and hasn't pushed it yet.
  let pushWaits = false
  let sincePush = Infinity
  let backWaits = false
  // The motion running now is ours (a skid or the hops home), so another may replace it.
  let mine: 'skid' | 'back' | null = null
  let setEyes = false

  function* ours(kind: 'skid' | 'back', motion: Motion): Motion {
    mine = kind
    try {
      yield* motion
    } finally {
      if (mine === kind) mine = null
    }
  }

  function goBack(): void {
    pushWaits = false
    if (body.shove === 0) {
      backWaits = false
      return
    }
    // The way home already under way is left to finish; only a skid gives way to it.
    if (mine === 'back') {
      backWaits = false
      return
    }
    if (mine) hops.cancel()
    if (hops.busy) {
      backWaits = true
      return
    }
    backWaits = false
    hops.run(ours('back', hopBack(body, effects, unit())))
  }

  /** Pinned, the sidebar moves the message box out from under it: the way home would lead through the air. */
  function putHome(): void {
    if (mine) hops.cancel()
    pushWaits = false
    backWaits = false
    if (body.shove === 0) return
    body.shove = 0
    body.r = 0
    body.shown.r = 0
    // Their canvas moves with the message box: the dust of the push would hang where Ember never was.
    particles.clear()
    hops.step(0)
  }

  function push(): void {
    const need = pushedBy(edge(), homeLeft(), unit())
    if (need <= body.shove) return
    body.shove = need
    sincePush = 0
    body.squash = -0.1
    effects.dust(420, 1)
    if (!hops.busy) hops.run(ours('skid', skid(body, effects, unit(), random)))
  }

  return {
    get pushed() {
      return body.shove !== 0
    },
    get looking() {
      return setEyes
    },
    set(next, nowStill) {
      still = nowStill
      if (nowStill) {
        if (mine) hops.cancel()
        pushWaits = false
        backWaits = false
        body.shove = next === 'floating' ? pushedBy(edge(), homeLeft(), unit()) : 0
        hops.step(0)
        return
      }
      if (next === 'floating') {
        // Floating again in the middle of the way back: it stops there, and the push goes on from where it is.
        if (mine) hops.cancel()
        backWaits = false
        pushWaits = true
      } else if (next === 'docked') {
        putHome()
      } else {
        goBack()
      }
    },
    frame(ms) {
      if (still) return false
      sincePush += ms
      // Held or on a trip: nothing is pushed until it is home.
      if (pushWaits && !hops.away) {
        pushWaits = false
        push()
      }
      if (backWaits && !hops.busy) goBack()

      const lookLeft = body.shove !== 0 && (mine === 'back' || sincePush < lookMs)
      if (lookLeft) {
        body.eyes = toPanel
        setEyes = true
      } else if (setEyes) {
        body.eyes = null
        setEyes = false
      }
      return pushWaits || backWaits || setEyes
    }
  }
}
