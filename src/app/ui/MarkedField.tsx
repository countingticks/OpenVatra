import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@app/lib/utils'

/** The looks of a prompt's name in a text. No padding, margin, font or weight: the letters must not move. */
export const markClass =
  'rounded-[4px] bg-mention-fill box-decoration-clone text-mention shadow-[0_0_0_1px_var(--mention-fill)]'

interface Mark {
  start: number
  end: number
}

/** The text as the layer draws it: the marked stretches in spans. */
function markedText(value: string, marks: readonly Mark[], markLook: string): React.ReactNode[] {
  let from = 0
  const parts = marks.flatMap(({ start, end }) => {
    const before = value.slice(from, start)
    from = end
    return [
      before,
      <span key={start} className={markLook}>
        {value.slice(start, end)}
      </span>
    ]
  })
  // A line break at the very end makes a line in a textarea; here only with a character after it.
  return [...parts, value.slice(from), value.endsWith('\n') ? '\u200b' : '']
}

/**
 * A `<textarea>` with stretches of its text marked. A textarea can't colour a part of its text, so with a mark a layer
 * behind it draws all of it and the textarea's own text is see-through. While an input method composes the textarea
 * draws the text itself: only it can draw what is being composed, with its underline.
 *
 * `className` goes to both, so it holds everything that places letters (type, line height, padding, border width);
 * `frameClassName` goes around them (place, background, corners).
 *
 * With `measured` the layer is there also without marks, see-through, so that a line of the text can be found
 * (`markedLine`).
 */
export function MarkedField({
  value,
  marks,
  className,
  frameClassName,
  measured = false,
  ref,
  onScroll,
  onCompositionStart,
  onCompositionEnd,
  ...props
}: Omit<React.ComponentProps<'textarea'>, 'value' | 'defaultValue'> & {
  value: string
  marks: readonly Mark[]
  frameClassName?: string
  measured?: boolean
}): React.JSX.Element {
  const field = useRef<HTMLTextAreaElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const [composing, setComposing] = useState(false)
  const marked = marks.length > 0
  const layered = marked || measured
  useImperativeHandle(ref, () => field.current as HTMLTextAreaElement, [])

  function follow(): void {
    if (layer.current && field.current) layer.current.scrollTop = field.current.scrollTop
  }
  useLayoutEffect(follow, [value, layered])
  useEffect(() => {
    if (!layered || !field.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(follow)
    observer.observe(field.current)
    return () => observer.disconnect()
  }, [layered])

  return (
    <div className={cn('relative', frameClassName)}>
      {layered && (
        <div
          ref={layer}
          aria-hidden
          // What scrolls can take the focus by Tab.
          tabIndex={-1}
          className={cn(
            // It scrolls as the textarea does, with a scrollbar nobody sees: so both break their lines at one width.
            'pointer-events-none absolute inset-0 overflow-y-auto wrap-break-word whitespace-pre-wrap select-none [scrollbar-color:transparent_transparent] forced-colors:invisible',
            className,
            (composing || !marked) && 'text-transparent'
          )}
        >
          {markedText(value, marks, cn(markClass, composing && 'text-transparent'))}
        </div>
      )}
      <textarea
        {...props}
        ref={field}
        value={value}
        onScroll={(event) => {
          follow()
          onScroll?.(event)
        }}
        onCompositionStart={(event) => {
          setComposing(true)
          onCompositionStart?.(event)
        }}
        onCompositionEnd={(event) => {
          setComposing(false)
          onCompositionEnd?.(event)
        }}
        className={cn(
          'relative',
          className,
          marked &&
            !composing &&
            // A see-through selection, or it would hide the layer's text. Only with the focus: globals.css hides the others.
            'text-transparent caret-foreground focus:selection:bg-[color-mix(in_srgb,AccentColor_38%,transparent)]'
        )}
      />
    </div>
  )
}
