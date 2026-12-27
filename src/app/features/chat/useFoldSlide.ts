// The slide of the sidebar when something in it folds or unfolds: the rows go up under what stands above them, or come
// down from it, with a fade, and everything below moves along. The page takes its new shape at once; only what is in
// view then moves from where it was, by transforms, so a group of hundreds of chats costs no more than one of five.
import { useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useReducedMotion } from '@app/ui/useReducedMotion'

/** The id of these animations. */
const slideId = 'fold-slide'
// Leaves gently and lands softly, without the rush in the middle that a long way makes of a steeper curve.
const easing = 'cubic-bezier(0.33, 0, 0.3, 1)'
/** Longer for a longer way, so that a long group doesn't rush by: 160 ms for a row or two, 300 for a full window. */
const durationOf = (distance: number): number => Math.max(160, Math.min(300, 140 + 0.35 * distance))
const at = (y: number): string => `translateY(${y}px)`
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
/** How far from its new place a piece starts and ends. */
interface Way {
  from: number
  to: number
}

function piecesOf(list: HTMLElement, view: DOMRect): Piece[] {
  return Array.from(list.querySelectorAll<HTMLElement>('[data-slide]'), (element) => {
    const { top, bottom } = element.getBoundingClientRect()
    return { element, key: element.dataset.slide!, top, bottom, seen: bottom > view.top && top < view.bottom }
  })
}

/**
 * The ways of the pieces that are there before and after, by key. Those that shift by the same keep together. When none
 * of them was in view they start just beyond its edge, and when none stays in view they stop there: where they really
 * were or will be can be thousands of pixels away, and the slide would be over before it is seen.
 */
function waysOf(now: Piece[], before: ReadonlyMap<string, Before>, view: DOMRect): Map<string, Way> {
  const byShift = new Map<number, { piece: Piece; was: Before }[]>()
  for (const piece of now) {
    const was = before.get(piece.key)
    if (!was) continue
    const shift = Math.round(was.top - piece.top)
    byShift.set(shift, [...(byShift.get(shift) ?? []), { piece, was }])
  }
  const ways = new Map<string, Way>()
  for (const [shift, moved] of byShift) {
    const way = { from: shift, to: 0 }
    const came = moved.filter(({ piece }) => piece.seen)
    const left = moved.filter(({ was }) => was.seen)
    if (left.length === 0 && came.length > 0) {
      way.from =
        shift > 0
          ? Math.min(shift, view.bottom - came[0].piece.top)
          : Math.max(shift, view.top - came.at(-1)!.piece.bottom)
    } else if (came.length === 0 && left.length > 0) {
      way.to =
        shift < 0
          ? Math.min(0, view.bottom - left[0].piece.top)
          : Math.max(0, view.top - left.at(-1)!.piece.bottom)
    }
    for (const { piece } of moved) ways.set(piece.key, way)
  }
  return ways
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

/** How far a run goes to be out of sight: its height, or what of it is in view. */
const heightOf = (run: Piece[], view: DOMRect): number =>
  Math.max(0, Math.min(run.at(-1)!.bottom - run[0].top, view.bottom - run[0].top, view.height))

const box = (top: number, height: number): HTMLElement => {
  const element = document.createElement('div')
  element.className = 'absolute inset-x-0 overflow-hidden'
  element.style.top = `${top}px`
  element.style.height = `${height}px`
  return element
}

/** A picture of a row that is gone. */
function pictureOf({ element, opacity, clip }: Before, top: number): HTMLElement {
  const picture = element.cloneNode(true) as HTMLElement
  for (const node of [picture, ...picture.querySelectorAll('*')]) {
    for (const name of ['id', 'data-slide', 'data-chat-row', 'data-heading']) node.removeAttribute(name)
  }
  const place = { position: 'absolute', left: '0', right: '0', top: `${top}px` }
  Object.assign(picture.style, place, { opacity, clipPath: clip })
  return picture
}

/** Gives a function that makes a change to `list` and slides from what was in view to what is. */
export function useFoldSlide(ref: RefObject<HTMLElement | null>): (change: () => void) => void {
  const reduced = useReducedMotion()
  // What is under way: the animations, and the pictures of the rows that are gone, in their frame.
  const running = useRef<{
    animations: Animation[]
    frame: HTMLElement | null
    pictures: Map<string, HTMLElement>
  }>({ animations: [], frame: null, pictures: new Map() })

  return (change) => {
    const list = ref.current
    // jsdom has no animate.
    if (reduced || !list?.animate) {
      flushSync(change)
      return
    }
    const view = list.getBoundingClientRect()
    const last = running.current
    const moving = last.animations.some(({ playState }) => playState === 'running')
    const old: Before[] = piecesOf(list, view).map((piece) => {
      const style = moving && piece.seen ? getComputedStyle(piece.element) : null
      return { ...piece, opacity: style?.opacity ?? '1', clip: style?.clipPath ?? 'none' }
    })
    const before = new Map(old.map((piece) => [piece.key, piece]))
    // A row on its way out may come back: from where its picture is.
    if (moving) {
      for (const [key, element] of last.pictures) {
        const { top, bottom } = element.getBoundingClientRect()
        const sheet = element.parentElement!
        const { opacity } = getComputedStyle(sheet)
        const hidden = sheet.parentElement!.getBoundingClientRect().top - top
        before.set(key, { element, key, top, bottom, seen: true, opacity, clip: inset(Math.max(0, hidden)) })
      }
    }
    for (const animation of last.animations) animation.cancel()
    last.frame?.remove()

    flushSync(change)

    const now = piecesOf(list, view)
    const after = new Map(now.map((piece) => [piece.key, piece]))
    const ways = waysOf(now, before, view)
    const startOf = (above: Piece | undefined): number => (above && ways.get(above.key)?.from) || 0
    const slides: { element: Element; from: Keyframe; to: Keyframe }[] = []
    let longest = 0

    // A group that only shifts moves as one: its rows can't come apart by a pixel then.
    const whole = new Set<Element>()
    for (const group of list.querySelectorAll('[data-group]')) {
      const inside = now.filter(({ element }) => group.contains(element))
      const way = inside[0] && ways.get(inside[0].key)
      if (!way || (way.from === 0 && way.to === 0)) continue
      const together = inside.every(({ key }) => {
        const was = before.get(key)
        return ways.get(key) === way && was?.opacity === '1' && was.clip === 'none'
      })
      if (!together) continue
      for (const { element } of inside) whole.add(element)
      if (!inside.some(({ key, seen }) => seen || before.get(key)!.seen)) continue
      slides.push({ element: group, from: { transform: at(way.from) }, to: { transform: at(way.to) } })
      longest = Math.max(longest, Math.abs(way.from - way.to))
    }
    for (const { element, key, seen } of now) {
      const was = before.get(key)
      const way = ways.get(key)
      if (!was || !way || whole.has(element) || !(was.seen || seen)) continue
      const clipped = was.clip !== 'none'
      if (way.from === 0 && way.to === 0 && was.opacity === '1' && !clipped) continue
      slides.push({
        element,
        from: { transform: at(way.from), opacity: was.opacity, ...(clipped && { clipPath: was.clip }) },
        to: { transform: at(way.to), opacity: 1, ...(clipped && { clipPath: inset(0) }) }
      })
      longest = Math.max(longest, Math.abs(way.from - way.to))
    }

    // A run hides behind the lower edge of the piece above it, which may be moving itself.
    for (const { above, run } of runsOf(now, before)) {
      const height = heightOf(run, view)
      const start = startOf(above) - height
      longest = Math.max(longest, Math.abs(start))
      for (const { element, top, seen } of run) {
        if (!seen) continue
        const into = top - run[0].top
        slides.push({
          element,
          from: { transform: at(start), opacity: 0, clipPath: inset(height - into) },
          to: { transform: at(0), opacity: 1, clipPath: inset(-into) }
        })
      }
    }

    const pictures = new Map<string, HTMLElement>()
    let frame: HTMLElement | null = null
    for (const { above, run } of runsOf(old, after)) {
      const height = heightOf(run, view)
      const seen = run.filter((piece) => piece.seen)
      if (height === 0 || seen.length === 0) continue
      if (!frame) {
        // As large as the view and no larger, so that it adds nothing to scroll. Neither the focus, the mouse nor a
        // screen reader finds what is in it.
        frame = box(list.scrollTop, list.clientHeight)
        frame.classList.add('pointer-events-none')
        frame.inert = true
        frame.ariaHidden = 'true'
        list.append(frame)
      }
      // The window has its upper edge at the piece above; the sheet with the rows goes up behind that.
      const window = box(run[0].top - view.top, height)
      const sheet = box(0, height)
      window.append(sheet)
      frame.append(window)
      for (const piece of seen) {
        const picture = pictureOf(piece, piece.top - run[0].top)
        sheet.append(picture)
        pictures.set(piece.key, picture)
      }
      slides.push({
        element: sheet,
        from: { transform: at(0), opacity: 1 },
        to: { transform: at(-height), opacity: 0 }
      })
      const along = -startOf(above)
      if (along !== 0)
        slides.push({ element: window, from: { transform: at(0) }, to: { transform: at(along) } })
      longest = Math.max(longest, height, Math.abs(along))
    }

    const timing = { id: slideId, duration: durationOf(longest), easing }
    const animations = slides.map(({ element, from, to }) => element.animate([from, to], timing))
    running.current = { animations, frame, pictures }
    // Also when the next slide cancels them.
    void Promise.allSettled(animations.map(({ finished }) => finished)).then(() => frame?.remove())
  }
}
