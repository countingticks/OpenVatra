import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '@app/ui/useReducedMotion'
import { thumbOf, wheelGoal } from './stripScroll'

const fadePx = 20
/** How fast the glide follows its goal: this many ms close most of the distance. */
const glideMs = 70

interface StripScroll {
  list: React.RefObject<HTMLDivElement | null>
  thumb: React.RefObject<HTMLDivElement | null>
  onScroll(): void
  /** Moves the tabs as the line under them is dragged from `from` by `dx`. */
  drag(from: number, dx: number): void
}

/**
 * Scrolls the row of tabs: the wheel, the line under them and the fades at their ends. `shown` is the shown tab's key,
 * which is scrolled into view when it changes; `tabs` changes when their widths may have.
 */
export function useStripScroll(shown: string | null, tabs: unknown): StripScroll {
  const list = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  // Where the wheel leads; null: nothing glides.
  const goal = useRef<number | null>(null)
  const reduced = useReducedMotion()

  // Set on the elements directly: scrolling must not render the tabs again.
  const measure = useCallback((): void => {
    if (!list.current || !thumb.current) return
    const { scrollLeft: at, scrollWidth: all, clientWidth: seen } = list.current
    const line = thumbOf(at, all, seen)
    thumb.current.hidden = line === null
    if (line) {
      thumb.current.style.width = `${line.width}px`
      thumb.current.style.left = `${line.left}px`
    }
    const left = at > 1 ? fadePx : 0
    const right = at < all - seen - 1 ? fadePx : 0
    list.current.style.maskImage =
      left || right
        ? `linear-gradient(to right, transparent, #000 ${left}px, #000 calc(100% - ${right}px), transparent)`
        : ''
  }, [])

  useLayoutEffect(() => {
    goal.current = null
    // Optional: jsdom has no layout, and no scrollIntoView.
    list.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.parentElement?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [shown])

  useLayoutEffect(measure, [measure, tabs])

  useEffect(() => {
    if (!list.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list.current)
    return () => observer.disconnect()
  }, [measure])

  useEffect(() => {
    const el = list.current
    if (!el) return
    let frame = 0
    // One glide follows the goal that the notches move: an animation started per notch would stutter.
    const glide = (at: number, before: number): void => {
      frame = requestAnimationFrame((time) => {
        if (goal.current === null) return
        const next = at + (goal.current - at) * (1 - Math.exp(-Math.max(0, time - before) / glideMs))
        if (Math.abs(goal.current - next) < 0.5) {
          el.scrollLeft = goal.current
          goal.current = null
          return
        }
        el.scrollLeft = next
        glide(next, time)
      })
    }
    const onWheel = (event: WheelEvent): void => {
      const { scrollLeft: at, scrollWidth: all, clientWidth: seen } = el
      // A touchpad scrolls sideways by itself.
      if (event.deltaX !== 0 || event.ctrlKey || all <= seen) return
      event.preventDefault()
      const still = goal.current === null
      goal.current = wheelGoal(goal.current ?? at, event.deltaY, all, seen)
      if (reduced) {
        el.scrollLeft = goal.current
        goal.current = null
      } else if (still) glide(at, performance.now())
    }
    // By hand: React's wheel listeners are passive, so they can't keep the page from scrolling.
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      cancelAnimationFrame(frame)
      goal.current = null
    }
  }, [reduced])

  const drag = useCallback((from: number, dx: number): void => {
    if (!list.current || !thumb.current) return
    goal.current = null
    const { scrollWidth: all, clientWidth: seen } = list.current
    list.current.scrollLeft = from + (dx * (all - seen)) / Math.max(1, seen - thumb.current.offsetWidth)
  }, [])

  return { list, thumb, onScroll: measure, drag }
}
