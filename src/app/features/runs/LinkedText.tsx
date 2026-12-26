import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AnswerLink, Attachment, SearchSource } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { Markdown } from '@app/ui/Markdown'
import { PreviewCard, PreviewCardContent } from '@app/ui/preview-card'
import { isWebUrl } from '@app/ui/webUrl'
import { siteOf } from './answerText'

/** What an answer's links need to be shown. */
export interface LinkedAnswer {
  links: readonly AnswerLink[]
  /** The files sent in the chat, then those of its project. */
  files: readonly Attachment[]
  /** The pages the answer's search found. */
  pages: readonly SearchSource[]
  /** The links came while the chat was open. */
  fade: boolean
  /** The pop-up stays inside it. */
  scroller?: React.RefObject<HTMLElement | null>
  /** `from` is the stretch's first piece. */
  onOpen(link: AnswerLink, from: HTMLElement): void
}

interface ShownLink {
  link: AnswerLink
  /** The file's name, or the page's title, which may be blank. */
  name: string
  /** A page's site; a file has none. */
  site?: string
}

/** The links to files the chat or its project still has and to pages the search found. */
function shownLinks(
  links: readonly AnswerLink[],
  files: readonly Attachment[],
  pages: readonly SearchSource[]
): ShownLink[] {
  return links.flatMap((link): ShownLink[] => {
    if (link.source !== undefined) {
      const page = pages.find((candidate) => candidate.n === link.source)
      return page && isWebUrl(page.url) ? [{ link, name: page.title.trim(), site: siteOf(page.url) }] : []
    }
    const file = files.find((candidate) => candidate.id === link.attachmentId)
    return file ? [{ link, name: file.name }] : []
  })
}

/** How long the pointer rests on a stretch before its pop-up opens. */
const restMs = 300
/** How long the pointer may be off both the stretch and the pop-up, on its way between them or between two lines. */
const leaveMs = 150

interface Pieces {
  shown: readonly ShownLink[]
  /** The links drawn darker. */
  isOn(index: number): boolean
  fade: boolean
  onPoint(index: number, event: React.MouseEvent): void
  onLeave(): void
  /** `visible`: it came by keyboard, not by a click. */
  onFocus(index: number, visible: boolean): void
  onBlur(): void
  onOpen(index: number): void
}

const PiecesContext = createContext<Pieces | null>(null)

/** One piece of a linked stretch. The first piece stands for the whole stretch to the keyboard and to screen readers. */
function Piece({
  index,
  first,
  last,
  children
}: {
  index: number
  first: boolean
  last: boolean
  children: ReactNode
}): ReactNode {
  const pieces = useContext(PiecesContext)
  // The window lost the focus while this had it, so getting it back is not the reader's doing.
  const windowLeft = useRef(false)
  if (pieces === null) return children
  const { link, name, site } = pieces.shown[index]
  const at = link.page === undefined ? '' : `page ${link.page} of `
  const from = at + (site === undefined ? name : [name, site].filter(Boolean).join(', '))
  const looks = {
    'data-linked': index,
    className: cn(
      'box-decoration-clone py-[1.5px] outline-hidden transition-[background-color] duration-120',
      // Only at the stretch's ends: where two pieces meet, the see-through greys would overlap in a darker line.
      first && '-ml-[2px] rounded-l-[4px] pl-[2px]',
      last && '-mr-[2px] rounded-r-[4px] pr-[2px]',
      pieces.isOn(index) ? 'bg-linked-on' : 'bg-linked'
    ),
    'data-fade': pieces.fade || undefined,
    onMouseMove: (event: React.MouseEvent) => pieces.onPoint(index, event),
    onMouseLeave: pieces.onLeave
  }
  if (!first) return <span {...looks}>{children}</span>
  return (
    // It takes Enter without being a button, for the reason below. aria-description is global in ARIA 1.3; the rule
    // knows 1.2.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/role-supports-aria-props
    <span
      {...looks}
      role="group"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- its text has links in it, so it can't be a button
      tabIndex={0}
      aria-description={`Closest passage: ${from}`}
      // The links inside have a focus and an Enter of their own.
      onFocus={(event) => {
        const returned = windowLeft.current
        windowLeft.current = false
        if (returned || event.target !== event.currentTarget) return
        pieces.onFocus(index, event.currentTarget.matches(':focus-visible'))
      }}
      onBlur={(event) => {
        if (event.target !== event.currentTarget) return
        windowLeft.current = document.activeElement === event.currentTarget
        pieces.onBlur()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return
        event.preventDefault()
        pieces.onOpen(index)
      }}
    >
      {children}
    </span>
  )
}

interface Card {
  index: number
  anchor: { getBoundingClientRect(): DOMRect; contextElement: Element }
  boundary: Element | undefined
}

/**
 * A finished answer's text with the stretches that are close to a file or a web page in grey, and the pop-up with the passage.
 * It also draws an answer without links, so the text isn't mounted anew (an open code block would close) when they come.
 */
export function LinkedText({
  text,
  sources,
  linked
}: {
  text: string
  sources?: readonly string[]
  linked: LinkedAnswer
}): React.JSX.Element {
  const { links, files, pages, scroller, onOpen } = linked
  const shown = useMemo(() => shownLinks(links, files, pages), [links, files, pages])
  const marks = useMemo(() => shown.map(({ link }) => ({ from: link.from, to: link.to })), [shown])
  // Kept as it was when the links came, so they fade in once.
  const [fade, setFade] = useState<boolean | null>(null)
  if (fade === null && shown.length > 0) setFade(linked.fade)
  const [pointed, setPointed] = useState<number | null>(null)
  const [focused, setFocused] = useState<number | null>(null)
  // The card stays while its pop-up fades out.
  const [card, setCard] = useState<Card | null>(null)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** The link whose file or page was just opened: the focus coming back to it opens nothing. */
  const opened = useRef<number | null>(null)

  const stopTimers = (): void => {
    clearTimeout(resting.current)
    clearTimeout(leaving.current)
  }
  useEffect(() => stopTimers, [])

  useEffect(() => {
    if (!open || card === null) return
    const { contextElement } = card.anchor
    const onScroll = (event: Event): void => {
      if (event.target instanceof Node && event.target.contains(contextElement)) setOpen(false)
    }
    // From the next frame on: a stretch that gets the focus is scrolled into view first.
    const frame = requestAnimationFrame(() => document.addEventListener('scroll', onScroll, true))
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open, card])

  const piecesOf = (index: number): HTMLElement[] =>
    Array.from(root.current?.querySelectorAll<HTMLElement>(`[data-linked="${index}"]`) ?? [])

  /** Opens the pop-up under the whole stretch, its left edge at `left`, or at the stretch's start. */
  const show = (index: number, left?: number): void => {
    const [first] = piecesOf(index)
    if (!first) return
    stopTimers()
    setCard({
      index,
      boundary: scroller?.current ?? undefined,
      anchor: {
        contextElement: first,
        getBoundingClientRect: () => {
          const boxes = piecesOf(index).map((piece) => piece.getBoundingClientRect())
          const top = Math.min(...boxes.map((box) => box.top))
          const bottom = Math.max(...boxes.map((box) => box.bottom))
          // Its first line, not its box: a stretch of two lines often starts right of where the second one does.
          const start = first.getClientRects()[0] ?? first.getBoundingClientRect()
          return new DOMRect(left ?? start.left, top, 0, bottom - top)
        }
      }
    })
    setOpen(true)
  }

  const leave = (): void => {
    stopTimers()
    setPointed(null)
    leaving.current = setTimeout(() => setOpen(false), leaveMs)
  }

  const openLink = (index: number): void => {
    const [first] = piecesOf(index)
    if (!first) return
    stopTimers()
    setOpen(false)
    opened.current = index
    onOpen(shown[index].link, first)
  }

  const pieces: Pieces = {
    shown,
    fade: fade === true,
    isOn: (index) => index === pointed || index === focused || (open && index === card?.index),
    onPoint: (index, { clientX, buttons }) => {
      stopTimers()
      setPointed(index)
      // A button is down: the reader is selecting text.
      if (buttons !== 0 || (open && card?.index === index)) return
      resting.current = setTimeout(() => show(index, clientX), restMs)
    },
    onLeave: leave,
    onFocus: (index, visible) => {
      const back = opened.current === index
      opened.current = null
      if (!visible) return
      setFocused(index)
      if (!back) show(index)
    },
    onBlur: () => {
      stopTimers()
      setFocused(null)
      setOpen(false)
    },
    onOpen: openLink
  }

  const current = card === null ? undefined : shown[card.index]
  return (
    <div ref={root}>
      <PiecesContext.Provider value={pieces}>
        <Markdown text={text} links={sources} marks={marks} Mark={Piece} />
      </PiecesContext.Provider>
      {card && current && (
        <PreviewCard
          open={open}
          // Everything else that closes it is decided here.
          onOpenChange={(_open, { reason }) => {
            if (reason === 'escape-key') setOpen(false)
          }}
        >
          <PreviewCardContent
            anchor={card.anchor}
            sideOffset={3}
            collisionBoundary={card.boundary}
            collisionPadding={12}
            collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
            render={<button type="button" />}
            tabIndex={-1}
            className="block cursor-pointer text-left"
            onMouseEnter={stopTimers}
            onMouseLeave={leave}
            // Keeps the focus on the sentence, which would otherwise close this before the click.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => openLink(card.index)}
          >
            <span className="line-clamp-2 break-words">{current.link.text.replace(/\s+/g, ' ').trim()}</span>
            <span className="mt-0.5 flex text-muted-foreground">
              {current.name !== '' && (
                <span title={current.name} className="fade-cut">
                  {current.name}
                </span>
              )}
              {current.site !== undefined && (
                <>
                  {current.name !== '' && <span className="shrink-0 whitespace-pre"> · </span>}
                  <span title={current.site} className="max-w-[60%] shrink-0 fade-cut">
                    {current.site}
                  </span>
                </>
              )}
              {current.link.page !== undefined && (
                <span className="shrink-0 whitespace-pre">{` · p. ${current.link.page}`}</span>
              )}
            </span>
          </PreviewCardContent>
        </PreviewCard>
      )}
    </div>
  )
}
