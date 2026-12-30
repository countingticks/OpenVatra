import { useLayoutEffect, useRef } from 'react'
import { yieldsSidebar } from '@app/features/panel'
import { useWindowWidth } from '@app/lib/useWindowWidth'
import { useAppDispatch } from '@app/store/hooks'
import type { Route } from '@app/store/route'
import { sidebarYieldsSet } from '@app/store/uiSlice'

/** Hides the sidebar where it doesn't fit. Only the moments below do, so in between the user can show it. */
export function useSidebarYields(panelOpen: boolean, route: Route): void {
  const dispatch = useAppDispatch()
  const yields = useWindowWidth((width) => yieldsSidebar(width, panelOpen))
  const before = useRef({ yields: false, panelOpen: false, route })
  // Before the paint, so no frame has three columns.
  useLayoutEffect(() => {
    const was = before.current
    before.current = { yields, panelOpen, route }
    if (yields && (!was.yields || (panelOpen && !was.panelOpen) || route !== was.route)) {
      dispatch(sidebarYieldsSet(true))
    } else if (!yields && was.yields) dispatch(sidebarYieldsSet(false))
  }, [yields, panelOpen, route, dispatch])
}
