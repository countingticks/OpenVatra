import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@app/lib/utils'

const step = 16 // px an arrow key moves it

/** The panel's left edge: dragged, or moved with the arrow keys. */
export function ResizeEdge({
  value,
  min,
  max,
  onResize,
  onDragging
}: {
  value: number
  min: number
  max: number
  /** Only with widths from `min` to `max`. */
  onResize(width: number): void
  /** The same function on every render. */
  onDragging(dragging: boolean): void
}): React.JSX.Element {
  const start = useRef({ x: 0, width: 0 })
  const [dragging, setDragging] = useState(false)
  // Also over when the edge goes in the middle of a drag.
  useLayoutEffect(() => {
    if (!dragging) return
    onDragging(true)
    return () => onDragging(false)
  }, [dragging, onDragging])
  const resize = (width: number): void => onResize(Math.max(min, Math.min(max, Math.round(width))))

  return (
    // A separator with a value is a control (ARIA's window splitter); the rules know only the one that divides content.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize side panel"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      // The mouse leaves the focus where it was: kept here, the edge would light up as soon as the window came back.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { x: event.clientX, width: value }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        if (dragging) resize(start.current.width + start.current.x - event.clientX)
      }}
      onLostPointerCapture={() => setDragging(false)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
        event.preventDefault()
        resize(value + (event.key === 'ArrowLeft' ? step : -step))
      }}
      className={cn(
        'absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none outline-hidden [-webkit-app-region:no-drag]',
        'before:absolute before:inset-y-0 before:left-0 before:w-0.5 hover:before:bg-muted-foreground focus-visible:before:bg-muted-foreground',
        dragging && 'before:bg-muted-foreground'
      )}
    />
  )
}
