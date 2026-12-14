import { useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@app/ui/button'

/** Page arrows and where you are, right-aligned under a list. Nothing with one page. */
export function Pager({
  page,
  pages,
  text,
  busy = false,
  onPage
}: {
  /** From 0. */
  page: number
  pages: number
  /** "6–10 of 19" */
  text: string
  /** The next page is on its way: Next stays focused and does nothing. */
  busy?: boolean
  onPage: (page: number) => void
}): React.JSX.Element | null {
  const previous = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  // The arrow that was pressed and is now disabled hands its focus to the other one.
  // A page that waits for a batch turns later than the press, so it also remembers the page it was pressed on.
  const pressed = useRef<{ arrow: 'previous' | 'next'; on: number } | null>(null)

  const first = page <= 0
  const last = page >= pages - 1
  useEffect(() => {
    if (busy) return
    const arrow = pressed.current?.arrow
    if (arrow === 'previous' && first) next.current?.focus()
    if (arrow === 'next' && last) previous.current?.focus()
    if (pressed.current && pressed.current.on !== page) pressed.current = null
  }, [page, first, last, busy])

  if (pages <= 1) return null

  return (
    <nav aria-label="Pages" className="flex items-center justify-end gap-1 pt-2">
      <span aria-live="polite" className="text-[12.5px] text-muted-foreground tabular-nums">
        {text}
      </span>
      <Button
        ref={previous}
        variant="ghost"
        size="icon-sm"
        aria-label="Previous page"
        disabled={first}
        onClick={() => {
          pressed.current = { arrow: 'previous', on: page }
          onPage(page - 1)
        }}
      >
        <ChevronLeft aria-hidden />
      </Button>
      <Button
        ref={next}
        variant="ghost"
        size="icon-sm"
        aria-label="Next page"
        disabled={last || busy}
        // A button that waits keeps its focus, so a screen reader user isn't thrown out of the pager.
        focusableWhenDisabled={busy && !last}
        className="aria-disabled:opacity-50"
        onClick={() => {
          if (busy) return
          pressed.current = { arrow: 'next', on: page }
          onPage(page + 1)
        }}
      >
        <ChevronRight aria-hidden />
      </Button>
    </nav>
  )
}
