import { useCallback, useLayoutEffect, useRef } from 'react'
import { cn } from '@app/lib/utils'
import { usePlatform } from '@app/platform/usePlatform'
import { usePageCover } from './usePageCover'

const failed = (error: unknown): void => console.error('Could not place the page', error)

/**
 * The page's place in the window. Tells main where it is while `shown`, and hides it otherwise. Main draws the page over
 * the app, or under it while something of the app lies there; the app is clear at this place then (styles/globals.css).
 */
export function PageView({
  tab,
  shown,
  expanded,
  resizing
}: {
  /** The tab's id. */
  tab: number
  shown: boolean
  expanded: boolean
  resizing: boolean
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
    if (!place.current || !browser) return
    const { x, y, width, height } = place.current.getBoundingClientRect()
    const box = `${tab} ${x} ${y} ${width} ${height}`
    if (told.current === box) return
    told.current = box
    browser.place(tab, { x, y, width, height }).catch(failed)
  }, [tab, browser])

  useLayoutEffect(() => {
    if (!shown || !browser) return
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(tell) : null
    if (place.current) sizes?.observe(place.current)
    window.addEventListener('resize', tell)
    return () => {
      sizes?.disconnect()
      window.removeEventListener('resize', tell)
      told.current = null
      browser.hide().catch(failed)
    }
  }, [shown, browser, tell])

  // After every render: it may have moved without another size.
  useLayoutEffect(() => {
    if (shown) tell()
  })

  useLayoutEffect(() => {
    if (!shown) return
    const root = document.documentElement
    root.dataset.page = expanded ? 'expanded' : 'beside'
    return () => {
      delete root.dataset.page
    }
  }, [shown, expanded])

  return (
    <>
      {/* The resize edge's: the page would lie over it. */}
      {!expanded && <div className="absolute inset-y-0 left-0 w-1.5 bg-background" />}
      <div ref={place} className={cn('absolute inset-0', !expanded && 'left-1.5')} />
    </>
  )
}
