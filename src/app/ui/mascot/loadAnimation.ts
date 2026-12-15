// Finds and parses the frame files. Vite bundles every assets/mascot/*.json at build time (about 200 kB of text),
// so switching states never waits for a file; each is parsed once, on first use.
import { parseAnimation, type Animation, type Frame, type MascotState } from './animation'

const files = import.meta.glob<unknown>('../assets/mascot/*.json', { eager: true, import: 'default' })
const cache = new Map<Clip, Animation>()

/** What Ember can play: a state, or `ready`, loading's burst at 100% that hands over to idle. */
export type Clip = MascotState | 'ready'

export function loadAnimation(clip: Clip): Animation {
  const cached = cache.get(clip)
  if (cached) return cached

  const animation = clip === 'ready' ? readyClip() : parseFile(clip)
  cache.set(clip, animation)
  return animation
}

function parseFile(state: MascotState): Animation {
  const json = files[`../assets/mascot/${state}.json`]
  if (json === undefined) throw new Error(`No frame file for mascot state "${state}"`)
  const animation = parseAnimation(json)
  if (animation.state !== state) throw new Error(`${state}.json describes "${animation.state}"`)
  return state === 'success' ? onTheGround(animation) : animation
}

const feet = 'RRRRR'

/**
 * Three success frames stand one pixel off the ground (feet in row 13, none in row 14). The hop is a curve now, so
 * they are moved down a row and Ember always stands where idle does.
 */
function onTheGround(animation: Animation): Animation {
  const lowered = (frame: Frame): Frame =>
    frame[13].includes(feet) && !frame[14].includes(feet)
      ? ['.'.repeat(frame[0].length), ...frame.slice(0, -1)]
      : frame
  return { ...animation, intro: animation.intro.map(lowered), loop: animation.loop.map(lowered) }
}

function readyClip(): Animation {
  const loading = loadAnimation('loading')
  if (!loading.progress?.ready.length) throw new Error('loading.json has no ready-* frames')
  const { ms, palette } = loading
  return { state: 'loading', ms, palette, intro: loading.progress.ready, loop: [], then: 'idle' }
}
