// "Follow the end" for a growing conversation: while the reader is at the bottom, new content keeps the view there;
// once they scroll up to read, it stops pulling them down and offers a way back instead.
import { useEffect, useRef, useState } from 'react'
import { keepPlaceOnZoom } from '@app/lib/keepPlaceOnZoom'
import { useReducedMotion } from '@app/ui/useReducedMotion'

/** How close to the bottom scrolling down must come to follow again. */
const nearEnd = 48

const toEnd = (el: HTMLElement): number => el.scrollHeight - el.scrollTop - el.clientHeight

/** How far up the reader is, as a share of the view, before the scroll-to-latest button shows. */
const farFromEnd = 0.6

const farAway = (el: HTMLElement): boolean => toEnd(el) > farFromEnd * el.clientHeight

function scrollToEnd(el: HTMLElement, behavior?: 'smooth'): void {
  if (behavior) el.scrollTo({ top: el.scrollHeight, behavior })
  else el.scrollTop = el.scrollHeight
}

/**
 * Follows the end of `scroller` as its first child grows; a new chat starts at its end. Only scrolling up stops it:
 * being away from the end doesn't, as a scroll event arrives a frame late, when a fast answer has already grown past it.
 */
export function useFollowEnd(
  scroller: React.RefObject<HTMLElement | null>,
  chatId: string | undefined
): {
  following: boolean
  showLatest: boolean
  jumpToLatest(): void
  /** Goes to the end at once and follows it. */
  followLatest(): void
  /** Stops following before the app scrolls up itself: the content's growth can be seen before that scroll is. */
  leaveEnd(): void
} {
  const [following, setFollowing] = useState(true)
  const [showLatest, setShowLatest] = useState(false)
  // Refs as well as state: the observers read the latest values without being set up again on every scroll.
  const followingRef = useRef(true)
  // Where the view last was, to tell scrolling up from the content growing under it.
  const lastTop = useRef(0)
  const reducedMotion = useReducedMotion()

  const follow = (value: boolean): void => {
    followingRef.current = value
    setFollowing(value)
  }

  // Another chat starts at its end, following. The state follows during render; the DOM in the effect.
  const [shownChat, setShownChat] = useState(chatId)
  if (shownChat !== chatId) {
    setShownChat(chatId)
    setFollowing(true)
    setShowLatest(false)
  }
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    scrollToEnd(el)
    lastTop.current = el.scrollTop
    followingRef.current = true
  }, [scroller, chatId])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onScroll = (): void => {
      const moved = el.scrollTop - lastTop.current
      // Rounding at a zoom moves the view up by less than a px; a slow scroll adds up.
      if (Math.abs(moved) >= 1) lastTop.current = el.scrollTop
      // At the very end first: content that got shorter moves the view up without the reader.
      if (toEnd(el) <= 1) followingRef.current = true
      else if (moved <= -1) followingRef.current = false
      else if (moved > 0 && toEnd(el) <= nearEnd) followingRef.current = true
      setFollowing(followingRef.current)
      setShowLatest(!followingRef.current && farAway(el))
    }
    // Before the scroll listener below, which then sees the place it was put back to.
    const stopKeeping = keepPlaceOnZoom(el)
    el.addEventListener('scroll', onScroll)
    const content = el.firstElementChild
    const observer =
      content && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (followingRef.current) {
              scrollToEnd(el)
              lastTop.current = el.scrollTop
            }
            setShowLatest(!followingRef.current && farAway(el))
          })
        : null
    if (content) observer?.observe(content)
    // The view gets shorter when the message box grows.
    observer?.observe(el)
    return () => {
      stopKeeping()
      el.removeEventListener('scroll', onScroll)
      observer?.disconnect()
    }
  }, [scroller])

  function goToEnd(behavior?: 'smooth'): void {
    const el = scroller.current
    if (!el) return
    scrollToEnd(el, behavior)
    lastTop.current = el.scrollTop
    follow(true)
    setShowLatest(false)
  }

  function jumpToLatest(): void {
    const smooth = !reducedMotion && typeof scroller.current?.scrollTo === 'function'
    goToEnd(smooth ? 'smooth' : undefined)
  }

  return { following, showLatest, jumpToLatest, followLatest: () => goToEnd(), leaveEnd: () => follow(false) }
}
