import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { AnswerLink, Attachment, SearchSource } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { Markdown } from '@app/ui/Markdown'
import { PreviewCard, PreviewCardContent } from '@app/ui/preview-card'
import { isWebUrl } from '@app/ui/webUrl'
import { shortFile, shortSite, siteOf } from './answerText'
import { keepLine } from './keepLine'
import { SourcePill } from './SourcePill'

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
  /** `from` is the link's pill. */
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

/** How long the pointer rests on a pill before its pop-up opens. */
const restMs = 300
/** How long the pointer may be off both the pill and the pop-up, on its way between them. */
const leaveMs = 150

interface Pieces {
  shown: readonly ShownLink[]
  /** The links whose sentence is grey and whose pill is marked. */
  isOn(index: number): boolean
  fade: boolean
  onPoint(index: number, event: React.MouseEvent): void
  onLeave(): void
  /** `visible`: it came by keyboard, not by a click. `quiet`: not the reader's doing, so it opens nothing. */
  onFocus(index: number, visible: boolean, quiet: boolean): void
  onBlur(): void
  onOpen(index: number): void
}

const PiecesContext = createContext<Pieces | null>(null)

/** One piece of a linked sentence. */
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
  if (pieces === null) return children
  const on = pieces.isOn(index)
  return (
    <span
      data-linked={index}
      data-on={on || undefined}
      className={cn(
        'box-decoration-clone py-[1.5px] transition-[background-color] duration-120',
        // Only at the stretch's ends: where two pieces meet, the see-through greys would overlap in a darker line.
        first && '-ml-[2px] rounded-l-[4px] pl-[2px]',
        last && '-mr-[2px] rounded-r-[4px] pr-[2px]',
        on && 'bg-linked-on'
      )}
    >
      {children}
    </span>
  )
}

/** The pill after a linked sentence. */
function PillEnd({ index }: { index: number }): React.ReactNode {
  const pieces = useContext(PiecesContext)
  // The window lost the focus while this had it, so getting it back is not the reader's doing.
  const windowLeft = useRef(false)
  if (pieces === null) return null
  const { link, name, site } = pieces.shown[index]
  const at = link.page === undefined ? '' : `page ${link.page} of `
  const from = at + (site === undefined ? name : [name, site].filter(Boolean).join(', '))
  return (
    <span data-pills={index} data-fade={pieces.fade || undefined} className="whitespace-nowrap select-none">
      <SourcePill
        name={site === undefined ? shortFile(name) : shortSite(site)}
        description={`Closest passage: ${from}`}
        on={pieces.isOn(index)}
        // Not on enter: that also comes to a still pointer, when what lay over the pill goes away.
        onMouseMove={(event) => pieces.onPoint(index, event)}
        onMouseLeave={pieces.onLeave}
        onFocus={(event) => {
          const returned = windowLeft.current
          windowLeft.current = false
          pieces.onFocus(index, event.currentTarget.matches(':focus-visible'), returned)
        }}
        onBlur={(event) => {
          windowLeft.current = document.activeElement === event.currentTarget
          pieces.onBlur()
        }}
        onClick={() => pieces.onOpen(index)}
      />
    </span>
  )
}

interface Card {
  index: number
  pill: HTMLElement
  boundary: Element | undefined
}

/**
 * A finished answer's text with a pill after each stretch that is close to a file or a web page, and the pop-up with the passage.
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

  // Whether there were links at the last commit; null before the first. StrictMode's second run finds it set.
  const had = useRef<boolean | null>(null)
  const some = shown.length > 0
  useLayoutEffect(() => {
    const before = had.current
    had.current = some
    // `fade`: they came while the answer was on screen, not with the chat.
    if (!some || before === true || !fade) return
    if (scroller?.current && root.current) keepLine(scroller.current, root.current)
  }, [some, fade, scroller])

  useEffect(() => {
    if (!open || card === null) return
    const { pill } = card
    const onScroll = (event: Event): void => {
      if (event.target instanceof Node && event.target.contains(pill)) setOpen(false)
    }
    // From the next frame on: a pill that gets the focus is scrolled into view first.
    const frame = requestAnimationFrame(() => document.addEventListener('scroll', onScroll, true))
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open, card])

  const pillOf = (index: number): HTMLElement | null =>
    root.current?.querySelector<HTMLElement>(`[data-pills="${index}"] button`) ?? null

  const show = (index: number): void => {
    const pill = pillOf(index)
    if (!pill) return
    stopTimers()
    setCard({ index, pill, boundary: scroller?.current ?? undefined })
    setOpen(true)
  }

  const leave = (): void => {
    stopTimers()
    setPointed(null)
    leaving.current = setTimeout(() => setOpen(false), leaveMs)
  }

  const openLink = (index: number): void => {
    const pill = pillOf(index)
    if (!pill) return
    stopTimers()
    setOpen(false)
    opened.current = index
    onOpen(shown[index].link, pill)
  }

  const pieces: Pieces = {
    shown,
    fade: fade === true,
    isOn: (index) => index === pointed || index === focused || (open && index === card?.index),
    onPoint: (index, { buttons }) => {
      // A button is down: the reader is selecting text.
      if (buttons !== 0 || index === pointed) return
      stopTimers()
      setPointed(index)
      // With another pill's pop-up still open there is nothing to wait for.
      if (!open) resting.current = setTimeout(() => show(index), restMs)
      else if (card?.index !== index) show(index)
    },
    onLeave: leave,
    onFocus: (index, visible, quiet) => {
      const back = opened.current === index
      opened.current = null
      if (!visible) return
      setFocused(index)
      if (!back && !quiet) show(index)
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
        <Markdown text={text} links={sources} marks={marks} Mark={Piece} MarkEnd={PillEnd} />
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
            anchor={card.pill}
            sideOffset={4}
            collisionBoundary={card.boundary}
            collisionPadding={12}
            collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
            render={<button type="button" />}
            tabIndex={-1}
            className="block cursor-pointer text-left"
            onMouseEnter={stopTimers}
            onMouseLeave={leave}
            // Keeps the focus on the pill, which would otherwise close this before the click.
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
