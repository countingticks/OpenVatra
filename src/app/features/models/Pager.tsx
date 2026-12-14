import { useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@app/ui/button'

/** Page arrows and where you are, right-aligned under a list. Nothing with one page. */
export function Pager({
  page,
  pages,
  text,
  onPage
}: {
  /** From 0. */
  page: number
  pages: number
  /** "6–10 of 19" */
  text: string
  onPage: (page: number) => void
}): React.JSX.Element | null {
  const previous = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  // The arrow that was pressed and is now disabled hands its focus to the other one.
  const pressed = useRef<'previous' | 'next' | null>(null)

  const first = page <= 0
  const last = page >= pages - 1
  useEffect(() => {
    if (pressed.current === 'previous' && first) next.current?.focus()
    if (pressed.current === 'next' && last) previous.current?.focus()
    pressed.current = null
  }, [page, first, last])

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
          pressed.current = 'previous'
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
        disabled={last}
        onClick={() => {
          pressed.current = 'next'
          onPage(page + 1)
        }}
      >
        <ChevronRight aria-hidden />
      </Button>
    </nav>
  )
}
