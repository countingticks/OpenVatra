import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@app/lib/utils'

const step = 16 // px an arrow key moves it

/** A resizable part's edge: dragged, or moved with the arrow keys. */
export function ResizeEdge({
  label,
  side,
  value,
  min,
  max,
  onResize,
  onDragging,
  onReset
}: {
  label: string
  /** The side of the resized part the edge is on. */
  side: 'left' | 'right'
  value: number
  min: number
  max: number
  /** Only with widths from `min` to `max`. */
  onResize(width: number): void
  /** The same function on every render. */
  onDragging(dragging: boolean): void
  /** A double-click. */
  onReset?(): void
}): React.JSX.Element {
  const start = useRef({ x: 0, width: 0 })
  const [dragging, setDragging] = useState(false)
  // Also over when the edge goes in the middle of a drag.
  useLayoutEffect(() => {
    if (!dragging) return
    onDragging(true)
    return () => onDragging(false)
  }, [dragging, onDragging])
  // Not for the width it has: what is kept may be more than there is room for, and a touch must not replace that.
  const resize = (wanted: number): void => {
    const width = Math.max(min, Math.min(max, Math.round(wanted)))
    if (width !== value) onResize(width)
  }
  /** Moving the edge this way widens the part: to the left for its left edge, to the right for its right one. */
  const outward = side === 'left' ? -1 : 1

  return (
    // A separator with a value is a control (ARIA's window splitter); the rules know only the one that divides content.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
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
        if (dragging) resize(start.current.width + outward * (event.clientX - start.current.x))
      }}
      onLostPointerCapture={() => setDragging(false)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
        event.preventDefault()
        resize(value + outward * (event.key === 'ArrowLeft' ? -step : step))
      }}
      onDoubleClick={onReset}
      className={cn(
        'absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none outline-hidden [-webkit-app-region:no-drag]',
        'before:absolute before:inset-y-0 before:w-0.5 hover:before:bg-muted-foreground focus-visible:before:bg-muted-foreground',
        side === 'left' ? 'left-0 before:left-0' : 'right-0 before:right-0',
        dragging && 'before:bg-muted-foreground'
      )}
    />
  )
}
