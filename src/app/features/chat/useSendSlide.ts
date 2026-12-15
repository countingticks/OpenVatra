import { useCallback, useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '@app/ui/useReducedMotion'

const slideMs = 380
const fadeMs = 140
const easing = 'cubic-bezier(0.2, 0, 0, 1)'

export interface SendSlide {
  /** The box's full-width row. */
  dock: React.RefObject<HTMLDivElement | null>
  /** Ember's positioned wrapper. */
  ember: React.RefObject<HTMLDivElement | null>
  greeting: React.RefObject<HTMLHeadingElement | null>
  /** Measures where things are. Call it right before the route gets the new chat's id. */
  start(): void
}

interface Kept {
  top: number
  greeting: { rect: DOMRect; text: string; className: string } | null
}

/** What the page can animate: not in jsdom, and not when the app holds still. */
function canAnimate(reduced: boolean): boolean {
  return !reduced && typeof Element.prototype.animate === 'function'
}

/**
 * Slides the message box from the middle of a new chat to the bottom of the chat that the first send opens. `start`
 * keeps where things were; the layout effect of the next chat change plays the move before the browser paints. Any
 * other change of chat finds nothing kept, so opening a chat never slides.
 */
export function useSendSlide(chatId: string | undefined): SendSlide {
  const dock = useRef<HTMLDivElement>(null)
  const ember = useRef<HTMLDivElement>(null)
  const greeting = useRef<HTMLHeadingElement>(null)
  const kept = useRef<Kept | null>(null)
  const shown = useRef(chatId)
  const reduced = useReducedMotion()

  const start = useCallback((): void => {
    if (!canAnimate(reduced) || !dock.current) return
    const heading = greeting.current
    kept.current = {
      top: dock.current.getBoundingClientRect().top,
      greeting: heading
        ? {
            rect: heading.getBoundingClientRect(),
            text: heading.textContent ?? '',
            className: heading.className
          }
        : null
    }
  }, [reduced])

  useLayoutEffect(() => {
    if (shown.current === chatId) return
    shown.current = chatId
    const before = kept.current
    kept.current = null
    if (!before || !canAnimate(reduced)) return

    const move = dock.current ? before.top - dock.current.getBoundingClientRect().top : 0
    if (dock.current && move !== 0) {
      dock.current.animate([{ transform: `translateY(${move}px)` }, { transform: 'none' }], {
        duration: slideMs,
        easing
      })
      ember.current?.animate(
        [
          { transform: 'scale(1.5)', transformOrigin: '0 94%' },
          { transform: 'none', transformOrigin: '0 94%' }
        ],
        { duration: slideMs, easing }
      )
    }

    if (before.greeting) {
      // A copy of the heading, not the heading: the page keeps exactly one h1, and the new chat has none.
      const copy = document.createElement('div')
      copy.setAttribute('aria-hidden', 'true')
      copy.className = before.greeting.className
      copy.textContent = before.greeting.text
      Object.assign(copy.style, {
        position: 'fixed',
        left: `${before.greeting.rect.left}px`,
        top: `${before.greeting.rect.top}px`,
        width: `${before.greeting.rect.width}px`,
        margin: '0',
        pointerEvents: 'none'
      })
      document.body.appendChild(copy)
      const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: fadeMs,
        easing,
        fill: 'forwards'
      })
      const remove = (): void => copy.remove()
      fade.onfinish = remove
      fade.oncancel = remove
    }
  }, [chatId, reduced])

  return { dock, ember, greeting, start }
}
