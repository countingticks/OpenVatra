import { useEffect, useRef } from 'react'
import { showMessage } from '@app/ui/messages'
import { useAppSelector } from '@app/store/hooks'
import { selectSettings } from '@app/store/settingsSlice'

/** Says the new percentage when the app's zoom changes, whether a key or the menu did it. */
export function useZoomMessage(): void {
  const factor = useAppSelector((state) => selectSettings(state).zoomFactor)
  const told = useRef(factor)
  useEffect(() => {
    if (factor === told.current) return
    told.current = factor
    showMessage({ text: `Zoom ${Math.round(factor * 100)}%`, about: 'zoom' })
  }, [factor])
}
