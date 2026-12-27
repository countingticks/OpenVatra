// The slide of the sidebar when something in it folds or unfolds: the rows go up under what stands above them, or come
// down from it, with a fade, and everything below moves along. The page takes its new shape at once; only what is in
// view then moves from where it was, by transforms, so a group of hundreds of chats costs no more than one of five.
import { useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useReducedMotion } from '@app/ui/useReducedMotion'

/** As the chevrons' turn. */
const timing: KeyframeAnimationOptions = { duration: 160, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }
// A negative inset clips nothing. Both ends of a clip need the same shape to move.
const inset = (top: number): string => `inset(${top}px 0px 0px 0px)`

/** Something that moves as one: a heading, a chat's row, Show more, a message. `data-slide` is its name. */
interface Piece {
  element: HTMLElement
  key: string
  top: number
  bottom: number
  seen: boolean
}
interface Before extends Piece {
  /** What a slide under way made of it. */
  opacity: string
  clip: string
}

function piecesOf(list: HTMLElement, view: DOMRect): Piece[] {
  return Array.from(list.querySelectorAll<HTMLElement>('[data-slide]'), (element) => {
    const { top, bottom } = element.getBoundingClientRect()
    return { element, key: element.dataset.slide!, top, bottom, seen: bottom > view.top && top < view.bottom }
  })
}

/** The pieces of `all` that aren't in `others`, as runs that stand together, each with the piece above it. */
function runsOf<T extends Piece>(all: T[], others: ReadonlyMap<string, Piece>): { above?: T; run: T[] }[] {
  const runs: { above?: T; run: T[] }[] = []
  let above: T | undefined
  let run: T[] | null = null
  for (const piece of all) {
    if (others.has(piece.key)) {
      above = piece
      run = null
    } else if (run) run.push(piece)
    else runs.push({ above, run: (run = [piece]) })
  }
  return runs
}

/** A picture of a row that is gone, which neither the focus, the mouse nor a screen reader finds. */
function pictureOf({ element, top }: Piece, view: DOMRect): HTMLElement {
  const picture = element.cloneNode(true) as HTMLElement
  for (const node of [picture, ...picture.querySelectorAll('*')]) {
    for (const name of ['id', 'data-slide', 'data-chat-row', 'data-heading']) node.removeAttribute(name)
  }
  Object.assign(picture.style, { position: 'absolute', left: '0', right: '0', top: `${top - view.top}px` })
  return picture
}

/** Takes a picture away, and what held it with the last one. */
function drop(picture: HTMLElement): void {
  const frame = picture.parentElement
  picture.remove()
  if (frame?.childElementCount === 0) frame.remove()
}

/** Gives a function that makes a change to `list` and slides from what was in view to what is. */
export function useFoldSlide(ref: RefObject<HTMLElement | null>): (change: () => void) => void {
  const reduced = useReducedMotion()
  // What is under way: the pieces of the page, and the pictures of those that are gone.
  const running = useRef({ animations: [] as Animation[], pictures: new Map<string, HTMLElement>() })

  return (change) => {
    const list = ref.current
    // jsdom has no animate.
    if (reduced || !list?.animate) {
      flushSync(change)
      return
    }
    const view = list.getBoundingClientRect()
    const { pictures } = running.current
    const moving = running.current.animations.some(({ playState }) => playState === 'running')
    const old: Before[] = piecesOf(list, view).map((piece) => {
      const style = moving && piece.seen ? getComputedStyle(piece.element) : null
      return { ...piece, opacity: style?.opacity ?? '1', clip: style?.clipPath ?? 'none' }
    })
    const before = new Map(old.map((piece) => [piece.key, piece]))
    // A row on its way out may come back: from where its picture is.
    for (const [key, element] of pictures) {
      const { top, bottom } = element.getBoundingClientRect()
      const { opacity, clipPath: clip } = getComputedStyle(element)
      before.set(key, { element, key, top, bottom, seen: true, opacity, clip })
    }
    for (const animation of running.current.animations) animation.cancel()

    flushSync(change)

    const now = piecesOf(list, view)
    const after = new Map(now.map((piece) => [piece.key, piece]))
    const move = (element: HTMLElement, from: Keyframe, to: Keyframe): Animation =>
      element.animate([from, to], timing)
    const animations: Animation[] = []
    const at = (y: number): string => `translateY(${y}px)`

    // How far below its place a piece starts that is there before and after. One that was out of view comes from the
    // edge of the view, not from where it was: that can be thousands of pixels away.
    const offset = (piece: Piece): number => {
      const was = before.get(piece.key)!
      const by = was.top - piece.top
      return was.seen ? by : Math.max(-view.height, Math.min(view.height, by))
    }
    for (const piece of now) {
      const was = before.get(piece.key)
      const picture = pictures.get(piece.key)
      if (picture) drop(picture)
      if (!was || !(was.seen || piece.seen)) continue
      const by = offset(piece)
      const clipped = was.clip !== 'none'
      if (by === 0 && was.opacity === '1' && !clipped) continue
      const animation = move(
        piece.element,
        { transform: at(by), opacity: was.opacity, ...(clipped && { clipPath: was.clip }) },
        { transform: at(0), opacity: 1, ...(clipped && { clipPath: inset(0) }) }
      )
      animations.push(animation)
    }

    // A run hides behind the lower edge of the piece above it, which may be moving itself.
    for (const { above, run } of runsOf(now, before)) {
      const height = Math.min(run.at(-1)!.bottom - run[0].top, view.height)
      const start = (above ? offset(above) : 0) - height
      for (const piece of run) {
        if (!piece.seen) continue
        const into = piece.top - run[0].top
        const animation = move(
          piece.element,
          { transform: at(start), opacity: 0, clipPath: inset(height - into) },
          { transform: at(0), opacity: 1, clipPath: inset(-into) }
        )
        animations.push(animation)
      }
    }

    let frame: HTMLElement | null = null
    for (const { above, run } of runsOf(old, after)) {
      const height = Math.min(run.at(-1)!.bottom - run[0].top, view.height)
      const end = (above ? -offset(after.get(above.key)!) : 0) - height
      for (const piece of run) {
        if (!piece.seen) continue
        if (!frame) {
          frame = document.createElement('div')
          frame.inert = true
          frame.ariaHidden = 'true'
          // As large as the view and no larger, so that it adds nothing to scroll.
          frame.className = 'pointer-events-none absolute inset-x-0 overflow-hidden'
          frame.style.top = `${list.scrollTop}px`
          frame.style.height = `${list.clientHeight}px`
          list.append(frame)
        }
        const picture = pictureOf(piece, view)
        frame.append(picture)
        pictures.set(piece.key, picture)
        const into = piece.top - run[0].top
        const animation = move(
          picture,
          {
            transform: at(0),
            opacity: piece.opacity,
            clipPath: piece.clip === 'none' ? inset(-into) : piece.clip
          },
          { transform: at(end), opacity: 0, clipPath: inset(height - into) }
        )
        const gone = (): void => {
          drop(picture)
          if (pictures.get(piece.key) === picture) pictures.delete(piece.key)
        }
        animation.onfinish = gone
        animation.oncancel = gone
      }
    }

    running.current.animations = animations
  }
}
