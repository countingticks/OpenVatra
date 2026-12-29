import { useCallback, useLayoutEffect, useRef } from 'react'
import { cn } from '@app/lib/utils'
import { usePlatform } from '@app/platform/usePlatform'
import { viewportSizes, type Viewport } from '@shared/browser'
import { usePageCover } from './usePageCover'

const failed = (error: unknown): void => console.error('Could not place the page', error)

/**
 * The box of a device's shape: as large as fits with 12px free on every side of the content (`edge` px of it on the
 * left are the resize edge's), never larger than the device. Around it a line and the muted colour, as shadows: a
 * background would hide a page that lies under the app.
 */
function sizedBox(viewport: Exclude<Viewport, 'responsive'>, edge: number): React.CSSProperties {
  const { width, height } = viewportSizes[viewport]
  const fit = `min(${width}px, 100cqw - ${edge + 24}px, (100cqh - 24px) * ${width / height})`
  return {
    top: 12,
    left: `calc(${edge}px + (100cqw - ${edge}px - ${fit}) / 2)`,
    width: `max(0px, ${fit})`,
    aspectRatio: `${width} / ${height}`,
    boxShadow: '0 0 0 1px var(--border), 0 0 0 100vmax var(--muted)'
  }
}

/**
 * The page's place in the window. Tells main where it is while it is there, and hides the page when it goes. Main draws
 * the page over the app, or under it while something of the app lies there; the app is clear at this place then
 * (styles/globals.css).
 */
export function PageView({
  tab,
  held,
  expanded,
  resizing,
  viewport
}: {
  /** The tab's id. */
  tab: number
  /** The layout isn't final yet, and will be before the paint: main isn't told of this one. */
  held: boolean
  expanded: boolean
  resizing: boolean
  viewport: Viewport
}): React.JSX.Element {
  const { browser } = usePlatform()
  const place = useRef<HTMLDivElement>(null)
  /** What main was told last; null while the page is hidden. */
  const told = useRef<string | null>(null)
  const covered = usePageCover(place, resizing, expanded)

  // Before the page is placed, so it never shows over what covers it.
  useLayoutEffect(() => {
    if (!covered || !browser) return
    browser.cover(true).catch(failed)
    return () => void browser.cover(false).catch(failed)
  }, [covered, browser])

  const tell = useCallback((): void => {
    if (held || !place.current || !browser) return
    const { x, y, width, height } = place.current.getBoundingClientRect()
    const box = `${tab} ${x} ${y} ${width} ${height}`
    if (told.current === box) return
    told.current = box
    browser.place(tab, { x, y, width, height }).catch(failed)
  }, [tab, held, browser])

  useLayoutEffect(() => {
    if (!browser) return
    return () => {
      told.current = null
      browser.hide().catch(failed)
    }
  }, [browser])

  // Another height of the window. Not its `resize`: that can come before React has the new width.
  useLayoutEffect(() => {
    if (!place.current || typeof ResizeObserver !== 'function') return
    const sizes = new ResizeObserver(tell)
    sizes.observe(place.current)
    return () => sizes.disconnect()
  }, [tell])

  // After every render: it may have moved without another size.
  useLayoutEffect(tell)

  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.page = expanded ? 'expanded' : 'beside'
    return () => {
      delete root.dataset.page
    }
  }, [expanded])

  return (
    <>
      {/* The resize edge's: the page would lie over it. Over the muted colour around a sized page. */}
      {!expanded && <div className="absolute inset-y-0 left-0 z-[1] w-1.5 bg-background" />}
      <div
        ref={place}
        className={cn('absolute', viewport === 'responsive' && ['inset-0', !expanded && 'left-1.5'])}
        style={viewport === 'responsive' ? undefined : sizedBox(viewport, expanded ? 0 : 6)}
      />
    </>
  )
}
