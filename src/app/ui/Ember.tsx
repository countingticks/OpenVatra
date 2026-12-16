import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { useReducedMotion } from './useReducedMotion'
import { mascotSize, type MascotState } from './mascot/animation'
import { type Clip } from './mascot/loadAnimation'
import { watchUser, type Attention } from './mascot/attention'
import { createPlayer, type Player } from './mascot/player'
import { createParticles, type Particles } from './mascot/effects'
import { createHops, pivot, type Hops } from './mascot/hops'
import { useDrag, type Roam } from './mascot/useDrag'
import { createPusher, type Pusher } from './mascot/pusher'
import { useFloatingPanel } from './floatingPanel'

export type { Roam }

/** What a parent can ask of Ember. */
export interface EmberHandle {
  /** The happy face for two seconds, then back to the shown state. */
  cheer(): void
}

/** The canvas over the page that holds Ember's dust and sparks, and the particles drawn on it. */
export interface EmberLayer {
  particles: Particles
  canvas: React.RefObject<HTMLCanvasElement | null>
}

interface EmberProps {
  ref?: React.Ref<EmberHandle>
  state: MascotState
  /** loading only: known progress 0–1. Leave out while unknown; at 1 the ready burst plays, then idle. */
  progress?: number
  /** Whole-number scale keeps every pixel the same size, so the art stays crisp. */
  scale?: 2 | 3
  /** Looks around and falls asleep while idle. */
  lively?: boolean
  /**
   * Where its dust and sparks go; without it there are none. `particles` is read once, when Ember mounts.
   * `canvas` is the one they are drawn on, over the chat.
   */
  layer?: EmberLayer
  /** Starts asleep; with `lively`, a mouse move or key wakes it into `state`. Read once, when Ember mounts. */
  asleep?: boolean
  /** A click it reacts to, before the hop. */
  onClick?: () => void
  /** Lets it be dragged; leaving it out ends a drag or trip and brings it home. */
  roam?: Roam
}

/** Idle this long without a mouse move or key and Ember falls asleep. */
const sleepAfterMs = 45_000
/** How often the clip moves one frame on. */
const tickMs = 100
/** Blend at most about 60 times a second (a 60 Hz screen, at 16.7 ms, keeps every frame). */
const minBlendGap = 15
/** A frame after a long gap (a stalled window) moves the hops and dust by no more than this. */
const longestFrame = 50
/** A click only starts the hops from a resting Ember. */
const clickable: readonly Clip[] = ['idle', 'sleeping', 'error']

function label(clip: Clip, progress: number | undefined): string {
  if (clip === 'loading' && progress !== undefined) return `Ember, loading ${Math.round(progress * 100)}%`
  return `Ember, ${clip}`
}

function subscribeHidden(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

const isHidden = (): boolean => document.hidden

/** What moves besides the pixels: the hops and the dust. Steps it and says whether it needs more frames. */
interface Rig {
  step(ms: number): boolean
}

/** The push, hops and dust, with the body's face and eyes handed on to the player. */
function createRig(hops: Hops, player: Player, pusher: Pusher): Rig {
  return {
    step(ms) {
      // The push comes first: it moves the body the hops then put on the page.
      const pushing = pusher.frame(ms)
      const moving = hops.step(ms)
      player.setFace(hops.body)
      if (hops.body.eyes) player.lookAt(hops.body.eyes)
      return moving || pushing
    }
  }
}

interface Painter {
  /** Puts the player's pixels on the canvas now. */
  draw(): void
  /** Asks for screen frames until the picture has settled; with `still` draws at once instead. */
  wake(still: boolean): void
  stop(): void
}

function createPainter(canvas: HTMLCanvasElement, player: Player, rig: Rig): Painter {
  // No context (a test environment without a canvas): nothing is drawn, the rest still works.
  const context = canvas.getContext('2d')
  const image = context?.createImageData(mascotSize, mascotSize)
  let frame = 0
  // Two clocks: the hops and dust move on every screen frame, the 16×16 picture blends at most every minBlendGap.
  let lastRig = 0
  let lastBlend = 0
  let blending = true

  const draw = (): void => {
    if (!context || !image) return
    image.data.set(player.pixels)
    context.putImageData(image, 0, 0)
  }
  const stop = (): void => {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  }
  const step = (): void => {
    frame = 0
    const now = performance.now()
    const moving = rig.step(Math.min(now - lastRig, longestFrame))
    lastRig = now
    // A 240 Hz screen would blend and draw 240 times a second for a 16×16 picture. The skipped frames keep their
    // time: the next blend gets everything since the last one.
    if ((blending || moving) && now - lastBlend >= minBlendGap) {
      blending = player.blend(now - lastBlend)
      lastBlend = now
      if (blending) draw()
    }
    if (blending || moving) frame = requestAnimationFrame(step)
  }

  return {
    draw,
    stop,
    wake(still) {
      if (still) {
        stop()
        draw()
        return
      }
      if (document.hidden) return
      const now = performance.now()
      // Frames may already be running for the hops or dust alone: the picture has to join them.
      if (!blending || !frame) lastBlend = now
      blending = true
      if (frame) return
      lastRig = now
      frame = requestAnimationFrame(step)
    }
  }
}

/** Ember, the mascot: plays the frames of `state`, then whatever a one-shot (like success) hands over to. */
export function Ember({
  ref,
  state,
  progress,
  scale = 2,
  lively = false,
  asleep = false,
  layer,
  onClick,
  roam
}: EmberProps): React.JSX.Element {
  const reducedMotion = useReducedMotion()
  const hidden = useSyncExternalStore(subscribeHidden, isHidden)
  const canvas = useRef<HTMLCanvasElement>(null)
  const mover = useRef<HTMLDivElement>(null)
  const home = useRef<HTMLDivElement>(null)
  const painter = useRef<Painter | null>(null)
  const [player] = useState(() => createPlayer(state, progress, { still: reducedMotion, asleep }))
  const [startedAsleep] = useState(asleep)
  const clip = useSyncExternalStore(player.subscribe, () => player.clip)
  const [particles] = useState(() => layer?.particles ?? createParticles())
  const hops = useRef<Hops | null>(null)
  const pusher = useRef<Pusher | null>(null)
  const panel = useFloatingPanel()

  // The interval and the listeners below outlive renders; they read what is current from here.
  const latest = useRef({ state, progress, scale, onClick, layerCanvas: layer?.canvas, edge: panel.edge })
  useLayoutEffect(() => {
    latest.current = { state, progress, scale, onClick, layerCanvas: layer?.canvas, edge: panel.edge }
  })
  const attention = useRef<Attention | null>(null)

  // The first picture is drawn before the browser paints, so Ember is never missing for a frame.
  useLayoutEffect(() => {
    if (!canvas.current || !mover.current || !home.current) return
    const element = canvas.current
    const made = createHops({
      element,
      mover: mover.current,
      home: home.current,
      layer: () => latest.current.layerCanvas?.current,
      particles,
      unit: () => latest.current.scale
    })
    hops.current = made
    const pushing = createPusher({
      hops: made,
      unit: () => latest.current.scale,
      edge: () => latest.current.edge(),
      homeLeft: () => home.current?.getBoundingClientRect().left ?? 0
    })
    pusher.current = pushing
    const painted = createPainter(element, player, createRig(made, player, pushing))
    painter.current = painted
    painted.draw()
    return () => {
      painted.stop()
      painter.current = null
      // Ember going takes its hops and dust with it.
      made.rest()
      hops.current = null
      pusher.current = null
    }
  }, [player, particles])

  // Still: no motion, the body at rest, nothing flying.
  useLayoutEffect(() => {
    if (!reducedMotion) return
    hops.current?.rest()
    if (hops.current) player.setFace(hops.current.body)
  }, [player, reducedMotion])

  // The floating sidebar shoves a lively Ember along the box and it hops home after; still, it just stands aside.
  const panelPhase = lively ? panel.phase : null
  useLayoutEffect(() => {
    pusher.current?.set(panelPhase, reducedMotion)
    painter.current?.wake(reducedMotion)
  }, [panelPhase, reducedMotion, player, particles])

  useLayoutEffect(() => {
    player.setStill(reducedMotion)
    painter.current?.wake(reducedMotion)
  }, [player, reducedMotion])

  // A new state from the parent restarts the animation; new progress alone only changes the ash line.
  // Only a change of value: right after mounting, `show` would wake an Ember that started asleep.
  const lastShown = useRef({ state, progress, reducedMotion })
  useLayoutEffect(() => {
    const last = lastShown.current
    lastShown.current = { state, progress, reducedMotion }
    const changed = last.state !== state || last.progress !== progress
    // The app applies Settings → Animations just after the first render; that must not wake it.
    if (changed || (last.reducedMotion !== reducedMotion && !startedAsleep)) player.show(state, progress)
    painter.current?.wake(reducedMotion)
  }, [player, state, progress, reducedMotion, startedAsleep])

  // The happy face; with it the hops, unless motion is off or they are already under way.
  const cheerNow = useCallback((): void => {
    player.cheer()
    if (!reducedMotion) hops.current?.cheer()
    painter.current?.wake(reducedMotion)
  }, [player, reducedMotion])

  useImperativeHandle(ref, () => ({ cheer: cheerNow }), [cheerNow])

  // A click is accepted from a resting Ember only; the same test lets it be picked up.
  const accepts = useCallback(
    (): boolean =>
      !(hops.current?.busy || pusher.current?.pushed || player.oneShot || !clickable.includes(player.clip)),
    [player]
  )
  const clicked = useCallback((): void => {
    if (!accepts()) return
    latest.current.onClick?.()
    cheerNow()
  }, [accepts, cheerNow])

  useDrag({
    canvas,
    home,
    hops,
    roam,
    still: reducedMotion,
    unit: scale,
    accepts,
    pickedUp: () => {
      // Awake for the whole trip.
      if (player.clip === 'sleeping') player.show(latest.current.state, latest.current.progress)
      painter.current?.wake(false)
    },
    arrived: () => player.cheer(),
    frames: () => painter.current?.wake(false)
  })

  // Added here, not as JSX props: the lint rules would ask for a key and a role, and a click on Ember is decoration.
  useEffect(() => {
    const element = canvas.current
    if (!element || !lively) return
    // The message box keeps the focus.
    const keepFocus = (event: MouseEvent): void => event.preventDefault()
    element.addEventListener('mousedown', keepFocus)
    element.addEventListener('click', clicked)
    return () => {
      element.removeEventListener('mousedown', keepFocus)
      element.removeEventListener('click', clicked)
    }
  }, [lively, clicked])

  useEffect(() => {
    if (hidden) painter.current?.stop()
    else painter.current?.wake(reducedMotion)
  }, [hidden, reducedMotion])

  // Looks around and sleeps only while idle and free to move; any real mouse move or key wakes it.
  const watching = lively && !reducedMotion
  useEffect(() => {
    if (!watching) return
    const watcher = watchUser(() => {
      if (player.clip !== 'sleeping') return
      player.show(latest.current.state, latest.current.progress)
      painter.current?.wake(false)
    })
    attention.current = watcher
    return () => {
      watcher.stop()
      attention.current = null
    }
  }, [player, watching])

  // A fresh idle starts the 45 s again, whether it follows a state or a one-shot.
  useEffect(() => {
    if (clip === 'idle') attention.current?.rested()
  }, [clip])

  // Reduced motion only needs the clock while a one-shot plays, to hand over when it would have ended.
  const running = !hidden && (!reducedMotion || player.oneShot)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      const watcher = attention.current
      // Away from home it neither sleeps nor looks at the mouse: the trip decides where it looks.
      if (
        watcher &&
        latest.current.state === 'idle' &&
        player.clip === 'idle' &&
        !hops.current?.away &&
        !pusher.current?.looking
      ) {
        if (watcher.idleMs() >= sleepAfterMs) player.show('sleeping')
        else if (home.current) player.lookAt(watcher.look(home.current.getBoundingClientRect()))
      }
      player.tick()
      painter.current?.wake(reducedMotion)
    }, tickMs)
    return () => clearInterval(timer)
  }, [player, running, reducedMotion])

  // Progress is information, not motion: it shows with reduced motion too.
  const size = mascotSize * scale
  return (
    <div ref={home} style={{ width: size, height: size, position: 'relative' }}>
      <div
        ref={mover}
        style={{ width: size, height: size, position: 'relative', transformOrigin: `50% ${pivot * 100}%` }}
      >
        <canvas
          ref={canvas}
          role="img"
          aria-label={label(clip, clip === 'loading' ? progress : undefined)}
          width={mascotSize}
          height={mascotSize}
          style={{
            width: size,
            height: size,
            imageRendering: 'pixelated',
            display: 'block',
            position: 'relative',
            transformOrigin: `50% ${pivot * 100}%`,
            cursor: roam ? 'grab' : undefined,
            touchAction: roam ? 'none' : undefined
          }}
        />
      </div>
    </div>
  )
}
