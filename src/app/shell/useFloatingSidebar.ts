// The closed sidebar floats over the content while the mouse rests on the title bar's button (design decision),
// and a click pins it. `ui.sidebarOpen` stays the saved, pinned state; this hook adds the short-lived states around it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen, sidebarToggled } from '@app/store/uiSlice'
import { useReducedMotion } from '@app/ui/useReducedMotion'
import { sidebarId } from './shortcuts'

export type SidebarState = 'closed' | 'floating' | 'leaving' | 'pinning' | 'open'

export interface FloatingSidebar {
  state: SidebarState
  /** For the title bar's button. */
  onMouseEnter(): void
  onMouseLeave(): void
  onClick(): void
}

export const floatDelays = { open: 300, close: 220, slide: 200, pin: 200 } // ms

/** The panel is 224px wide; a little more counts as still on it. */
const panelEdge = 232

type Phase = 'closed' | 'floating' | 'leaving'

/** A menu, dialog or the search/rename field in the panel keeps it up: closing under them would lose their state. */
function panelInUse(): boolean {
  if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return true
  const active = document.activeElement
  return active instanceof HTMLInputElement && !!document.getElementById(sidebarId)?.contains(active)
}

export function useFloatingSidebar(toggle: React.RefObject<HTMLButtonElement | null>): FloatingSidebar {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const reduced = useReducedMotion()
  const [phase, setPhase] = useState<Phase>('closed')
  const [wasOpen, setWasOpen] = useState(sidebarOpen)
  const openTimer = useRef<number | undefined>(undefined)

  // Closed, from any state, at once (adjusted while rendering so no frame shows the old phase).
  if (wasOpen !== sidebarOpen) {
    setWasOpen(sidebarOpen)
    if (!sidebarOpen && phase !== 'closed') setPhase('closed')
  }

  const pinning = sidebarOpen && phase !== 'closed'

  const cancelOpen = useCallback((): void => {
    window.clearTimeout(openTimer.current)
    openTimer.current = undefined
  }, [])

  // Pinned from floating or leaving: the panel stays drawn over the content while it makes room.
  useEffect(() => {
    if (!pinning) return
    const timer = window.setTimeout(() => setPhase('closed'), reduced ? 0 : floatDelays.pin)
    return () => window.clearTimeout(timer)
  }, [pinning, reduced])

  // Floating: watch for the mouse going outside, and Esc.
  const floating = phase === 'floating' && !sidebarOpen
  useEffect(() => {
    if (!floating) return
    let wait: number | undefined

    function leave(): void {
      const panel = document.getElementById(sidebarId)
      if (panel?.contains(document.activeElement)) toggle.current?.focus()
      setPhase(reduced ? 'closed' : 'leaving')
    }
    function startWait(): void {
      if (wait !== undefined) return
      wait = window.setTimeout(() => {
        wait = undefined
        if (!panelInUse()) leave()
      }, floatDelays.close)
    }
    function onMouseMove(event: MouseEvent): void {
      if (event.buttons !== 0) return
      if (event.clientX > panelEdge) {
        startWait()
      } else {
        window.clearTimeout(wait)
        wait = undefined
      }
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented || panelInUse()) return
      window.clearTimeout(wait)
      wait = undefined
      leave()
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('keydown', onKeyDown)
    document.documentElement.addEventListener('mouseleave', startWait)
    return () => {
      window.clearTimeout(wait)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('keydown', onKeyDown)
      document.documentElement.removeEventListener('mouseleave', startWait)
    }
  }, [floating, reduced, toggle])

  // Leaving: slides out, then closed.
  const leaving = phase === 'leaving' && !sidebarOpen
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => setPhase('closed'), floatDelays.slide)
    return () => window.clearTimeout(timer)
  }, [leaving])

  // Ctrl+B, the menu or the palette can change the pinned state while the 300 ms run: a late float would flip it.
  useEffect(() => cancelOpen, [cancelOpen, sidebarOpen])

  const onMouseEnter = useCallback((): void => {
    if (sidebarOpen || phase === 'floating') return
    cancelOpen()
    openTimer.current = window.setTimeout(() => {
      openTimer.current = undefined
      setPhase('floating')
    }, floatDelays.open)
  }, [sidebarOpen, phase, cancelOpen])

  const onClick = useCallback((): void => {
    cancelOpen()
    dispatch(sidebarToggled())
  }, [cancelOpen, dispatch])

  let state: SidebarState
  if (sidebarOpen) state = pinning && !reduced ? 'pinning' : 'open'
  else state = phase

  return { state, onMouseEnter, onMouseLeave: cancelOpen, onClick }
}
