import {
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

/** What a parent can ask of Ember. */
export interface EmberHandle {
  /** The happy face for two seconds, then back to the shown state. */
  cheer(): void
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
}

/** Idle this long without a mouse move or key and Ember falls asleep. */
const sleepAfterMs = 45_000
/** How often the clip moves one frame on. */
const tickMs = 100
/** Blend at most about 60 times a second (a 60 Hz screen, at 16.7 ms, keeps every frame). */
const minBlendGap = 15

function label(clip: Clip, progress: number | undefined): string {
  if (clip === 'loading' && progress !== undefined) return `Ember, loading ${Math.round(progress * 100)}%`
  return `Ember, ${clip}`
}

function subscribeHidden(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

const isHidden = (): boolean => document.hidden

interface Painter {
  /** Puts the player's pixels on the canvas now. */
  draw(): void
  /** Asks for screen frames until the picture has settled; with `still` draws at once instead. */
  wake(still: boolean): void
  stop(): void
}

function createPainter(canvas: HTMLCanvasElement, player: Player): Painter {
  // No context (a test environment without a canvas): nothing is drawn, the rest still works.
  const context = canvas.getContext('2d')
  const image = context?.createImageData(mascotSize, mascotSize)
  let frame = 0
  let last = 0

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
    // A 240 Hz screen would blend and draw 240 times a second for a 16×16 picture. The skipped frames keep their
    // time: the next blend gets everything since the last one.
    if (now - last < minBlendGap) {
      frame = requestAnimationFrame(step)
      return
    }
    const moved = player.blend(now - last)
    last = now
    if (!moved) return
    draw()
    frame = requestAnimationFrame(step)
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
      if (document.hidden || frame) return
      last = performance.now()
      frame = requestAnimationFrame(step)
    }
  }
}

/** Ember, the mascot: plays the frames of `state`, then whatever a one-shot (like success) hands over to. */
export function Ember({ ref, state, progress, scale = 2, lively = false }: EmberProps): React.JSX.Element {
  const reducedMotion = useReducedMotion()
  const hidden = useSyncExternalStore(subscribeHidden, isHidden)
  const canvas = useRef<HTMLCanvasElement>(null)
  const painter = useRef<Painter | null>(null)
  const [player] = useState(() => createPlayer(state, progress, { still: reducedMotion }))
  const clip = useSyncExternalStore(player.subscribe, () => player.clip)

  // The interval below outlives renders; it reads what is current from here.
  const latest = useRef({ state, progress })
  useLayoutEffect(() => {
    latest.current = { state, progress }
  })
  const attention = useRef<Attention | null>(null)

  // The first picture is drawn before the browser paints, so Ember is never missing for a frame.
  useLayoutEffect(() => {
    if (!canvas.current) return
    const made = createPainter(canvas.current, player)
    painter.current = made
    made.draw()
    return () => {
      made.stop()
      painter.current = null
    }
  }, [player])

  useLayoutEffect(() => {
    player.setStill(reducedMotion)
    painter.current?.wake(reducedMotion)
  }, [player, reducedMotion])

  // A new state from the parent restarts the animation; new progress alone only changes the ash line.
  useLayoutEffect(() => {
    player.show(state, progress)
    painter.current?.wake(reducedMotion)
  }, [player, state, progress, reducedMotion])

  useImperativeHandle(
    ref,
    () => ({
      cheer() {
        player.cheer()
        painter.current?.wake(reducedMotion)
      }
    }),
    [player, reducedMotion]
  )

  useEffect(() => {
    if (hidden) painter.current?.stop()
    else painter.current?.wake(reducedMotion)
  }, [hidden, reducedMotion])

  // Reduced motion only needs the clock while a one-shot plays, to hand over when it would have ended.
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

  const running = !hidden && (!reducedMotion || player.oneShot)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      const watcher = attention.current
      if (watcher && latest.current.state === 'idle' && player.clip === 'idle') {
        if (watcher.idleMs() >= sleepAfterMs) player.show('sleeping')
        else if (canvas.current) player.lookAt(watcher.look(canvas.current.getBoundingClientRect()))
      }
      player.tick()
      painter.current?.wake(reducedMotion)
    }, tickMs)
    return () => clearInterval(timer)
  }, [player, running, reducedMotion])

  // Progress is information, not motion: it shows with reduced motion too.
  const size = mascotSize * scale
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={label(clip, clip === 'loading' ? progress : undefined)}
      width={mascotSize}
      height={mascotSize}
      style={{ width: size, height: size, imageRendering: 'pixelated', display: 'block' }}
    />
  )
}
