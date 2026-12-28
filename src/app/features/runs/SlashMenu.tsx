import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PromptItem } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { menuMaxHeight, menuPlace, titleRow, type MenuSpot } from './menuPlace'
import { commandReason, slashOptionId, type SlashCommand } from './slashCommands'

export type SlashRow =
  { kind: 'command'; command: SlashCommand } | { kind: 'prompt'; prompt: PromptItem } | { kind: 'new' }

/** A field the menu stands beside, over the whole page, and what scrolls it. */
interface Beside {
  /** What the menu lines up with. */
  field: React.RefObject<HTMLElement | null>
  scroller?: React.RefObject<HTMLElement | null>
  /** Where the caret's line is, for a field too tall to stand beside. */
  line?(): { top: number; bottom: number } | null
}

/** The narrowest a menu beside a field is, and what it leaves of the window's width. */
const minWidth = 360
const sideMargin = 12

/**
 * The style of a menu beside a field, read once a frame: scrolling, a resized window, a second line in the field and
 * the sidebar's slide all move the field, and the slide is a transform that no event or observer reports.
 */
function useBeside(
  list: React.RefObject<HTMLDivElement | null>,
  beside: Beside | undefined
): React.CSSProperties {
  const [style, setStyle] = useState<React.CSSProperties>({ maxHeight: menuMaxHeight })
  const spot = useRef<MenuSpot | null>(null)
  const field = beside?.field
  const scroller = beside?.scroller
  // Read anew each frame, without restarting the loop.
  const line = useRef(beside?.line)
  useLayoutEffect(() => {
    line.current = beside?.line
  })
  useLayoutEffect(() => {
    if (!field) return
    let frame = 0
    let last = ''
    const place = (): void => {
      frame = requestAnimationFrame(place)
      const el = list.current
      const at = field.current?.getBoundingClientRect()
      if (!el || !at) return
      let next: React.CSSProperties = { maxHeight: menuMaxHeight }
      // A field without a width can't be measured.
      if (at.width !== 0) {
        const caret = line.current?.() ?? null
        const found = menuPlace({
          field: at,
          line: caret,
          viewBottom: scroller?.current?.getBoundingClientRect().bottom ?? window.innerHeight,
          // The content's height, which a max-height set before doesn't shrink.
          wanted: Math.min(menuMaxHeight, el.scrollHeight + el.offsetHeight - el.clientHeight),
          spot: spot.current
        })
        spot.current = { by: found.by, side: found.side }
        const by = found.by === 'line' && caret ? caret : at
        const width = Math.min(Math.max(at.width, minWidth), window.innerWidth - 2 * sideMargin)
        next = {
          left: Math.max(sideMargin, at.right - width),
          width,
          maxHeight: found.maxHeight,
          // Hidden, not unmounted: the menu stays open, so Enter still picks.
          visibility: found.shown ? undefined : 'hidden',
          ...(found.side === 'above' ? { bottom: window.innerHeight - by.top + 8 } : { top: by.bottom + 8 })
        }
      }
      const read = JSON.stringify(next)
      if (read === last) return
      last = read
      setStyle(next)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [list, field, scroller])
  return style
}

/**
 * The commands and prompts matching what follows a `/` in a text box. The box keeps the focus. It is above the box it
 * is in, or, with `beside`, over the page on the side of a field that has room.
 */
export function SlashMenu({
  id,
  rows,
  active,
  args,
  onPick,
  beside
}: {
  id: string
  rows: SlashRow[]
  active: number
  /** What follows a command's name in the draft; null while only the name is typed. */
  args: string | null
  onPick(row: SlashRow): void
  beside?: Beside
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(menuMaxHeight)
  const placed = useBeside(list, beside)
  const over = beside !== undefined
  const maxHeight = over ? placed.maxHeight : height
  useLayoutEffect(() => {
    if (over) return
    const measure = (): void => {
      // The menu's bottom stays put above the message box, whatever its height. 0: nothing can be measured.
      const bottom = list.current?.getBoundingClientRect().bottom ?? 0
      setHeight(bottom === 0 ? menuMaxHeight : Math.max(0, Math.min(menuMaxHeight, bottom - titleRow)))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [over])

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active, rows.length, maxHeight])

  const menu = (
    <div
      ref={list}
      id={id}
      role="listbox"
      aria-label="Commands and prompts"
      tabIndex={-1}
      style={over ? placed : { maxHeight: height }}
      // A press on the menu, its edge and scrollbar too, must not take the focus from the box.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        // With animations off every change takes a frame, the height too: the scroll above would see the old one.
        'transition-none',
        'flex flex-col overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md',
        // Over the title bar and Ember, under dialogs and pop-ups.
        over ? 'fixed z-40' : 'absolute inset-x-0 bottom-full z-10 mb-2'
      )}
    >
      {rows.map((row, index) => {
        const reason = row.kind === 'command' ? commandReason(row.command, args) : null
        const name =
          row.kind === 'command' ? row.command.name : row.kind === 'prompt' ? row.prompt.name : null
        const hint = row.kind === 'command' ? row.command.hint : undefined
        const description =
          row.kind === 'command'
            ? (reason ?? row.command.description)
            : row.kind === 'prompt'
              ? row.prompt.description
              : 'Save a text you use often'
        return (
          // Keys belong to the textbox (aria-activedescendant); a row only takes mouse picks.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={`${row.kind}:${name}`}
            id={slashOptionId(id, index)}
            role="option"
            aria-selected={index === active}
            aria-disabled={reason !== null || undefined}
            tabIndex={-1}
            onClick={() => {
              if (reason === null) onPick(row)
            }}
            className={cn(
              'flex items-baseline gap-3 rounded-lg px-2.5 py-1.5 text-sm',
              index === active && 'bg-focus-fill',
              reason !== null && 'opacity-60'
            )}
          >
            {name === null ? (
              <span className="shrink-0">New prompt…</span>
            ) : (
              <span title={`/${name}`} className="max-w-[60%] shrink-0 fade-cut font-mono">
                /{name}
              </span>
            )}
            {args !== null && hint && (
              <span className="shrink-0 font-mono text-muted-foreground">{hint}</span>
            )}
            <span title={description} className="min-w-0 fade-cut text-muted-foreground">
              {description}
            </span>
          </div>
        )
      })}
    </div>
  )
  // Out of the transcript's entries and column, which would cut it off or move what is `fixed`.
  return over ? createPortal(menu, document.body) : menu
}
