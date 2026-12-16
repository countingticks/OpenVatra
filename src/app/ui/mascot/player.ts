// Ember's engine: which frame is wanted, and the picture that blends towards it. No DOM, no timers, no React:
// the component calls `tick` every 100 ms and `blend` on every screen frame.
import {
  composeFrame,
  mascotSize,
  nextBlinkTick,
  playLength,
  stillTick,
  withEyes,
  withLean,
  withLook,
  type Look,
  type MascotState
} from './animation'
import { grain } from './grain'
import { loadAnimation, type Clip } from './loadAnimation'

/** What a trip does to Ember's looks: shut eyes, a lean, and how much of it is gone or not yet lit. */
export interface Face {
  shut: boolean
  lean: -1 | 0 | 1
  /** 0 whole, 1 gone, pixel by pixel. */
  gone: number
  /** 1 whole, 0 nothing, from the ground up. */
  rise: number
}

const wholeFace: Face = { shut: false, lean: 0, gone: 0, rise: 1 }

export interface Player {
  readonly clip: Clip
  /** The clip ends by itself (success, ready). */
  readonly oneShot: boolean
  /** What to draw now: 16×16 RGBA, row by row, colours not multiplied by alpha. The same array every time. */
  readonly pixels: Uint8ClampedArray
  show(state: MascotState, progress?: number): void
  /** Plays the happy face over the shown state, then returns to it. Does nothing while a one-shot plays. */
  cheer(): void
  /** Where the eyes look, in the clip idle only; takes effect with the next tick. */
  lookAt(look: Look): void
  /** Shut eyes, a lean and missing pixels, over whatever plays; the picture follows at the next blend. */
  setFace(face: Face): void
  /** One frame of the clip further; the caller calls it every 100 ms. */
  tick(): void
  /** Moves `pixels` towards the current frame. False when they already show it, so nothing needs drawing. */
  blend(ms: number): boolean
  setStill(still: boolean): void
  /** Called after `clip` or the shown progress changed. Returns the way to stop. */
  subscribe(listener: () => void): () => void
}

const channels = mascotSize * mascotSize * 4
/** Time constants (ms) of the blend: slower for a moment after a change of clip. */
const settledTime = 38
const changeTime = 100
const changeLasts = 380
/** A long gap between frames (a stalled window) must not jump the picture. */
const longestStep = 50

function wantedClip(state: MascotState, progress: number | undefined): Clip {
  return state === 'loading' && progress !== undefined && progress >= 1 ? 'ready' : state
}

/** The clip a one-shot returns to: a finished loading or a success counts as showing idle. */
const returnClip = (requested: Clip): Clip =>
  requested === 'success' || requested === 'ready' ? 'idle' : requested

export function createPlayer(
  state: MascotState,
  progress?: number,
  options: {
    still?: boolean
    random?: () => number
    /** Starts fast asleep, whatever `state` says. */
    asleep?: boolean
  } = {}
): Player {
  // Read at each call, so a test can spy on Math.random after the player exists.
  const random = (): number => (options.random ?? Math.random)()
  const listeners = new Set<() => void>()
  // Float32 for the blend: Uint8ClampedArray would round every small step away.
  const current = new Float32Array(channels)
  const target = new Float32Array(channels)
  const pixels = new Uint8ClampedArray(channels)

  let requested = options.asleep ? 'sleeping' : wantedClip(state, progress)
  let base = returnClip(requested)
  let clip: Clip = requested
  let animation = loadAnimation(clip)
  let tick = 0
  let blinkAt: number | undefined
  let shownProgress = progress
  let still = options.still ?? false
  let age = 0
  let look: Look = [0, 0]
  // Some pixels were taken away at once and are not drawn yet.
  let cut = false
  let face: Face = wholeFace

  const notify = (): void => listeners.forEach((listener) => listener())

  /** Colours are kept multiplied by alpha while blending, so a pixel fading in never flashes dark. */
  function writePixels(): void {
    for (let i = 0; i < channels; i += 4) {
      const alpha = current[i + 3]
      if (alpha < 0.5) {
        pixels.fill(0, i, i + 4)
        continue
      }
      const share = alpha / 255
      pixels[i] = current[i] / share
      pixels[i + 1] = current[i + 1] / share
      pixels[i + 2] = current[i + 2] / share
      pixels[i + 3] = alpha
    }
  }

  /** Works out the wanted picture. When nothing may move, it is shown at once. */
  function retarget(): void {
    const bar = clip === 'loading' ? shownProgress : undefined
    const composed = still
      ? composeFrame(animation, stillTick(animation), { progress: bar })
      : composeFrame(animation, tick, { blinkAt, progress: bar })
    // The eyes of every other clip are the clip's own; nothing moves them while still.
    let frame = !still && clip === 'idle' ? withLook(composed, look) : composed
    // Shut eyes are the middle of the blink; only idle has one.
    const { blink } = animation
    if (face.shut && clip === 'idle' && blink)
      frame = withEyes(frame, blink.steps[Math.floor(blink.steps.length / 2)])
    frame = withLean(frame, face.lean)
    const lowest = 16 - 16 * face.rise
    target.fill(0)
    frame.forEach((row, y) => {
      for (let x = 0; x < mascotSize; x++) {
        const color = animation.palette[row[x]]
        if (!color) continue
        const i = (y * mascotSize + x) * 4
        // Pixels that are gone go at once, not fading: they fall away one by one.
        if (grain[y * mascotSize + x] < face.gone || y < lowest) {
          if (current[i + 3] !== 0) {
            current[i + 3] = 0
            cut = true
          }
          continue
        }
        target[i] = parseInt(color.slice(1, 3), 16)
        target[i + 1] = parseInt(color.slice(3, 5), 16)
        target[i + 2] = parseInt(color.slice(5, 7), 16)
        target[i + 3] = 255
      }
    })
    if (still) {
      current.set(target)
      writePixels()
    }
  }

  function begin(next: Clip): void {
    clip = next
    animation = loadAnimation(next)
    tick = 0
    blinkAt = animation.blink ? nextBlinkTick(0, animation.ms, random) : undefined
    age = 0
    retarget()
  }

  begin(clip)
  if (options.asleep) {
    // As if the falling asleep were over.
    tick = stillTick(animation)
    retarget()
  }
  current.set(target)
  writePixels()

  return {
    get clip() {
      return clip
    },
    get oneShot() {
      return Number.isFinite(playLength(animation))
    },
    pixels,

    show(next, nextProgress) {
      const wanted = wantedClip(next, nextProgress)
      const progressChanged = nextProgress !== shownProgress
      shownProgress = nextProgress
      if (wanted !== requested) {
        const wasLoading = returnClip(requested) === 'loading'
        requested = wanted
        base = returnClip(wanted)
        const answering = wanted === 'thinking' || wanted === 'streaming'
        // A burst when loading ends in an answer; a clip that is already playing only changes what follows it.
        if (wasLoading && answering && !still) {
          begin('ready')
          notify()
          return
        }
        if ((clip === 'ready' && answering) || (clip === 'success' && wanted === 'idle')) return
        begin(wanted)
        notify()
        return
      }
      // The same clip goes on; only the ash line can change.
      if (progressChanged) {
        retarget()
        notify()
      }
    },

    lookAt(next) {
      look = next
    },

    setFace(next) {
      if (
        next.shut === face.shut &&
        next.lean === face.lean &&
        next.gone === face.gone &&
        next.rise === face.rise
      ) {
        return
      }
      face = { ...next }
      retarget()
    },

    cheer() {
      if (Number.isFinite(playLength(animation))) return
      begin('success')
      notify()
    },

    tick() {
      tick += 1
      if (tick >= playLength(animation)) {
        // `requested` stays, so asking for the same state again doesn't replay the one-shot.
        begin(base)
        notify()
        return
      }
      if (still) return
      const { blink } = animation
      if (blink && blinkAt !== undefined && tick >= blinkAt + blink.steps.length) {
        blinkAt = nextBlinkTick(tick, animation.ms, random)
      }
      retarget()
    },

    blend(ms) {
      const step = Math.min(ms, longestStep)
      const time = age < changeLasts ? changeTime : settledTime
      age += step
      if (!cut && current.every((value, i) => value === target[i])) return false
      cut = false

      const share = 1 - Math.exp(-step / time)
      let close = true
      for (let i = 0; i < channels; i++) {
        current[i] += (target[i] - current[i]) * share
        if (Math.abs(target[i] - current[i]) >= 0.5) close = false
      }
      if (close) current.set(target)
      writePixels()
      return true
    },

    setStill(next) {
      if (next === still) return
      still = next
      if (still) retarget()
      else begin(clip)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
