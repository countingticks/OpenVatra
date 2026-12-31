// Whether something of the app lies over a web page's place, so that main puts the page under the app's layer.
import { useLayoutEffect, useState } from 'react'
import { useFloatingPanel } from '@app/ui/floatingPanel'
import { useOverPanel } from '@app/ui/overPanel'

/** Menus, dialogs and tooltips: Base UI draws each in a child of <body> beside the app's own. */
function overlaysBeside(place: HTMLElement): HTMLElement[] {
  return [...document.body.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement && !child.contains(place)
  )
}

function meets(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** One that closes has `data-closed` instead of `data-open`: it no longer counts. */
function isOverlaid(place: HTMLElement): boolean {
  const box = place.getBoundingClientRect()
  return overlaysBeside(place).some((overlay) =>
    [...overlay.querySelectorAll('[data-open]')].some((open) => meets(open.getBoundingClientRect(), box))
  )
}

/** Whether something of the app lies over `place`. */
export function usePageCover(
  place: React.RefObject<HTMLElement | null>,
  resizing: boolean,
  expanded: boolean
): boolean {
  const [overlaid, setOverlaid] = useState(false)
  const floating = useFloatingPanel().phase === 'floating'
  const away = useOverPanel()

  useLayoutEffect(() => {
    const element = place.current
    if (!element) return
    const check = (): void => setOverlaid(isOverlaid(element))

    // Nothing in the app's own tree is watched: an answer changes that many times a second.
    const inside = new MutationObserver(check)
    const watch = (): void => {
      inside.disconnect()
      for (const overlay of overlaysBeside(element))
        inside.observe(overlay, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-open', 'style']
        })
      check()
    }
    const beside = new MutationObserver(watch)
    beside.observe(document.body, { childList: true })
    // The place can move while a menu stays open, as when the window is resized.
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null
    sizes?.observe(element)
    watch()
    return () => {
      inside.disconnect()
      beside.disconnect()
      sizes?.disconnect()
    }
  }, [place, resizing, expanded])

  return overlaid || (expanded && floating) || resizing || away
}
