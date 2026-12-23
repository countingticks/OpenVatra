import { useLayoutEffect, useRef } from 'react'
import { keepingPlace } from '@app/ui/keepingPlace'

/** The slides in styles/globals.css take 200ms; more, as the side panel is drawn before it starts. */
const slideMs = 300
/** Blocks this far outside the view, as a share of its height, still take part: re-wrapped lines move others into view. */
const around = 0.5
/** How deep to look for blocks that are out of view inside one that is partly in it (a long answer). */
const deepest = 8

const boxes = new Set(['block', 'flex', 'grid', 'flow-root', 'list-item'])

interface Block {
  element: HTMLElement
  height: number
}

/**
 * The largest blocks of `content` that lie wholly outside `top` to `bottom`, without the one that has the focus: it would
 * lose it. Only reads.
 */
function outside(content: Element, top: number, bottom: number, depth = 0): Block[] {
  const found: Block[] = []
  for (const element of content.children) {
    if (!(element instanceof HTMLElement)) continue
    const rect = element.getBoundingClientRect()
    if (rect.height === 0 || !boxes.has(getComputedStyle(element).display)) continue
    const out = rect.bottom < top || rect.top > bottom
    if (out && !element.contains(document.activeElement)) found.push({ element, height: rect.height })
    else if (depth < deepest) found.push(...outside(element, top, bottom, depth + 1))
  }
  return found
}

/**
 * Keeps the slides of the sidebar and the side panel light. They resize the chat on every frame, and wrapping a long
 * conversation again takes longer than a frame. So while one runs, what is far out of view keeps its height and isn't laid
 * out. `place` changes when a slide starts.
 */
export function useLightSlide(row: React.RefObject<HTMLElement | null>, place: string, still: boolean): void {
  const shown = useRef(place)
  const held = useRef<HTMLElement[]>([])
  const timer = useRef<number | undefined>(undefined)

  useLayoutEffect(() => {
    if (shown.current === place) return
    shown.current = place
    if (still) return
    // Another slide on top of a running one: what is held stays so until the last one ends.
    window.clearTimeout(timer.current)
    if (held.current.length === 0) {
      const views = row.current?.querySelectorAll<HTMLElement>('[role="log"]') ?? []
      const blocks = Array.from(views).flatMap((view) => {
        const { top, bottom, height } = view.getBoundingClientRect()
        return outside(view, top - height * around, bottom + height * around)
      })
      for (const { element, height } of blocks) {
        element.style.contentVisibility = 'hidden'
        // `auto`: without it the browser forgets the height it remembers for a message that is out of view.
        element.style.containIntrinsicHeight = `auto ${height}px`
      }
      held.current = blocks.map(({ element }) => element)
    }
    timer.current = window.setTimeout(() => release(held.current.splice(0)), slideMs)
  }, [row, place, still])

  useLayoutEffect(() => {
    const kept = held.current
    return () => {
      window.clearTimeout(timer.current)
      release(kept.splice(0))
    }
  }, [])
}

function release(elements: HTMLElement[]): void {
  // They get the heights of the chat's new width now, those above the view too.
  keepingPlace(elements[0]?.closest<HTMLElement>('[role="log"]') ?? null, () => {
    for (const element of elements) {
      element.style.contentVisibility = ''
      element.style.containIntrinsicHeight = ''
    }
  })
}
