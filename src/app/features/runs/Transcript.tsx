import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import type { Attachment, PromptItem, Quote, SearchSource, UsedPrompt } from '@app/core/generated'
import { findNames } from '@app/lib/promptNames'
import { cn } from '@app/lib/utils'
import { Button } from '@app/ui/button'
import { Hint } from '@app/ui/Hint'
import { usePlatform } from '@app/platform/usePlatform'
import { AnswerActions } from './AnswerActions'
import { AnswerBlock } from './AnswerBlock'
import { AttachmentPreview } from './AttachmentPreview'
import { FileChip } from './FileChip'
import { joined, thoughtLabel, sourceUrls } from './answerText'
import { InputEditor } from './InputEditor'
import { LiveEntry } from './LiveEntry'
import { CopyButton } from '@app/ui/CopyButton'
import { MessageActions } from './MessageActions'
import { MessageTime } from './MessageTime'
import { linkUrl } from './passageUrl'
import { PromptName } from './PromptName'
import { QuoteBlock } from './QuoteBlock'
import { RewindButton } from './RewindButton'
import { chatFiles, firstInputs, type RunView, type TranscriptEntry } from './runView'
import { SourceList } from './SourceList'
import { SummaryLine } from './SummaryLine'
import { batchStart } from './transcriptWindow'
import { useHeldAnswer } from './useHeldAnswer'

// Failures the model settings can fix (decision 20).
const settingsFixes = new Set(['model_not_found', 'model_load_failed', 'context_too_small'])

interface TranscriptProps {
  view: RunView
  /** The chat's model, for "Loading <model>…". */
  model: string
  modelLoading: boolean
  onContinue(runId: string): void
  onOpenModelSettings(): void
  /** Answers the last turn again (also what Retry does). */
  onRegenerate(): void
  /** Answers the last turn again with a web search; left out when none can run. */
  onSearchWeb?(): void
  /**
   * Sends this run's first message again with this text, removing that run and every later one; rejects with an
   * `Error` whose message can be shown when it could not be sent.
   */
  onEdit(runId: string, text: string, quotes: Quote[], attachments: string[]): Promise<void>
  /** Removes this run and every later one and puts its first message in the box; resolves when that is done or failed. */
  onRewind(runId: string): Promise<void>
  /** Makes a new chat with the conversation up to this answer and opens it; undefined when the chat can't branch. */
  onBranch?(seq: number): void
  /** Shows an attached text file, at a passage (UTF-16 units of its text) or as it is; `from` is what was clicked. */
  onOpenFile(
    file: Attachment,
    place: { at: number; len: number; page?: number } | null,
    from: HTMLElement
  ): void
  /** Shows a web page an answer was given, at the passage; left out: the default browser. */
  onOpenPage?(url: string, from: HTMLElement): void
  /** The files of the chat's project: links lead to them too. The same array until they change. */
  projectFiles?: readonly Attachment[]
  /** The saved prompts offered and marked while a message is edited; undefined while they aren't known. */
  prompts?: readonly PromptItem[]
  /** The caret has just come into a `/word` of the edited message. */
  onSlash?(): void
  /** The transcript's first row, shown once the window reaches the first entry. */
  header?: React.ReactNode
  /** The element the transcript scrolls in: earlier entries mount as it nears the top, keeping the reader's place. */
  scroller?: React.RefObject<HTMLElement | null>
  /** An entry's key the window must hold (find). */
  reveal?: string | null
  /** Inputs past this seq were just sent here: their bubbles rise in. Null or left out: none do. */
  risingAfter?: number | null
}

/** How far above the view the first rendered entry may be before the batch before it mounts. */
const preload = '1200px 0px 0px 0px'

/** The pages of an answer without a search: one array, so its marks aren't made anew at every render. */
const noPages: readonly SearchSource[] = []

/** The project's files of a chat outside one: one array, for the same reason. */
const noFiles: readonly Attachment[] = []

/** The answers among the entries that have links. */
function linkedKeys(entries: TranscriptEntry[]): string[] {
  return entries.flatMap((entry) => (entry.kind === 'answer' && entry.links.length > 0 ? [entry.key] : []))
}

/** A sent message's text, the names of its own prompts opening what they stood for. */
function namedText(text: string, prompts: readonly UsedPrompt[]): React.ReactNode {
  const found = findNames(
    text,
    prompts.map((prompt) => prompt.name)
  )
  if (found.length === 0) return text
  let from = 0
  const parts = found.flatMap(({ start, end, name }) => {
    const before = text.slice(from, start)
    from = end
    const prompt = prompts.find((candidate) => candidate.name === name)!
    return [before, <PromptName key={start} typed={text.slice(start, end)} prompt={prompt} />]
  })
  return [...parts, text.slice(from)]
}

/** A chat's conversation: the user's bubbles, the answers, the live answer and the notices, in reading order. */
export function Transcript({
  view,
  model,
  modelLoading,
  onContinue,
  onOpenModelSettings,
  onRegenerate,
  onSearchWeb,
  onEdit,
  onRewind,
  onBranch,
  onOpenFile,
  onOpenPage,
  projectFiles = noFiles,
  prompts,
  onSlash,
  header,
  scroller,
  reveal,
  risingAfter
}: TranscriptProps): React.JSX.Element {
  const { core } = usePlatform()
  const [editing, setEditing] = useState<string | null>(null)
  // The messages that have had an editor: their bubbles come back without rising again.
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set())
  // The message whose edit was cancelled: its Edit button gets the focus back.
  const refocus = useRef<string | null>(null)
  const [previewing, setPreviewing] = useState<Attachment | null>(null)
  // What is shown; everything that decides on the chat's state reads the view, which is already past a held answer.
  const entries = useHeldAnswer(view.entries)
  const { start, sentinel } = useWindow(entries, scroller, reveal ?? null)
  // What sending an edit removes fades; -1: nothing is edited, or its entry is gone.
  const editedAt = entries.findIndex((entry) => entry.key === editing)
  const files = useMemo(() => [...chatFiles(view.entries), ...projectFiles], [view.entries, projectFiles])
  // The answers whose links need no fade: those that had them when the chat opened, then those drawn since.
  const [drawnLinks] = useState(() => new Set(linkedKeys(entries)))
  useEffect(() => {
    for (const key of linkedKeys(entries.slice(start))) drawnLinks.add(key)
  }, [entries, start, drawnLinks])
  // Only the last turn can be regenerated, and nothing is redone while a run is at work.
  // A summary, the "summarising" line and a compact run's notice are not turns.
  const last = view.entries.findLast(
    (entry) =>
      entry.kind !== 'summary' && entry.kind !== 'summarising' && !(entry.kind === 'notice' && entry.compact)
  )
  const idle = view.activeRun === null
  const starters = firstInputs(view.entries)
  // A message of files or quotes alone has nothing to search for.
  const searchable = (runId: string): boolean => {
    const input = view.entries.findLast((entry) => entry.kind === 'input' && entry.runId === runId)
    return input?.kind === 'input' && input.text.trim() !== ''
  }
  const render = (entry: TranscriptEntry): React.JSX.Element | null => {
    switch (entry.kind) {
      case 'input':
        if (editing === entry.key) {
          return (
            <InputEditor
              text={entry.text}
              quotes={entry.quotes}
              attachments={entry.attachments}
              prompts={prompts}
              onSlash={onSlash}
              scroller={scroller}
              onSend={(text, quotes, attachments) =>
                onEdit(entry.runId, text, quotes, attachments).then(() => setEditing(null))
              }
              onCancel={() => {
                refocus.current = entry.key
                setEditing(null)
              }}
            />
          )
        }
        return (
          <div
            className={cn(
              'flex flex-col items-end gap-1',
              !edited.has(entry.key) &&
                risingAfter != null &&
                entry.seq > risingAfter &&
                'animate-in fade-in slide-in-from-bottom-[10px] duration-260 ease-(--panel-ease)'
            )}
          >
            {entry.attachments.length > 0 && (
              <ul
                aria-label="Attached files"
                className={cn('flex max-w-[80%] gap-2 overflow-x-auto pb-1', entry.queued && 'opacity-60')}
              >
                {entry.attachments.map((file) => (
                  <li key={file.id} className="shrink-0">
                    <FileChip
                      attachment={file}
                      name={file.name}
                      status="done"
                      onOpen={(chip) =>
                        file.kind === 'image' ? setPreviewing(file) : onOpenFile(file, null, chip)
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            {(entry.text.trim() !== '' || entry.quotes.length > 0) && (
              <div
                data-find
                className={cn(
                  'max-w-[80%] rounded-2xl bg-bubble px-4 py-2.5 text-[15px] leading-[1.55] wrap-break-word whitespace-pre-wrap select-text',
                  entry.queued && 'opacity-60'
                )}
              >
                {entry.quotes.map((quote, index) => (
                  <div key={index}>
                    <QuoteBlock text={quote.text} />
                    {quote.reply && <p className="mb-2 whitespace-pre-wrap">{quote.reply}</p>}
                  </div>
                ))}
                {entry.text.trim() !== '' && <div data-quote>{namedText(entry.text, entry.prompts)}</div>}
              </div>
            )}
            {entry.queued && <span className="text-xs text-muted-foreground">Queued</span>}
            <MessageActions>
              <CopyButton
                text={
                  entry.text.trim() !== ''
                    ? entry.text
                    : entry.quotes
                        .map((quote) => quote.reply)
                        .filter(Boolean)
                        .join('\n\n') || entry.attachments.map((file) => file.name).join('\n')
                }
                label="Copy message"
              />
              {starters.has(entry.key) && (
                <Hint label={idle ? 'Edit' : 'Stop the answer first'} describe={!idle}>
                  <Button
                    ref={(button: HTMLElement | null) => {
                      if (!button || refocus.current !== entry.key) return
                      refocus.current = null
                      button.focus({ preventScroll: true })
                    }}
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Edit message"
                    aria-disabled={!idle || undefined}
                    onClick={() => {
                      if (!idle) return
                      setEdited((keys) => new Set(keys).add(entry.key))
                      setEditing(entry.key)
                    }}
                  >
                    <Pencil aria-hidden className="size-3.5" />
                  </Button>
                </Hint>
              )}
              {starters.has(entry.key) && (
                <RewindButton blocked={!idle} onRewind={() => onRewind(entry.runId)} />
              )}
              <MessageTime time={entry.time} />
            </MessageActions>
          </div>
        )
      case 'answer':
        return (
          <AnswerBlock
            text={joined(entry.parts, 'text')}
            reasoning={joined(entry.parts, 'reasoning')}
            thinkingLabel={thoughtLabel(entry.stats?.reasoningMs)}
            quotable
            links={entry.search ? sourceUrls(entry.search) : undefined}
            linked={{
              links: entry.links,
              files,
              pages: entry.search?.sources ?? noPages,
              fade: !drawnLinks.has(entry.key),
              scroller,
              onOpen: (link, from) => {
                if (link.source !== undefined) {
                  const page = entry.search?.sources.find((source) => source.n === link.source)
                  if (!page) return
                  const address = linkUrl(page.url, link)
                  if (onOpenPage) onOpenPage(address, from)
                  // Main gives a new window's address to the default browser.
                  else window.open(address, '_blank', 'noreferrer')
                  return
                }
                const file = files.find((candidate) => candidate.id === link.attachmentId)
                if (file) onOpenFile(file, { at: link.at ?? 0, len: link.len ?? 0, page: link.page }, from)
              }
            }}
          >
            {entry.search && (entry.search.failed || entry.stats?.contextFull !== true) && (
              <SourceList search={entry.search} />
            )}
            {entry.stats?.truncated === true ? (
              <p className="mt-2 text-sm text-muted-foreground">
                Stopped: it reached the longest answer set for this chat
              </p>
            ) : entry.stats?.contextFull === true ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {joined(entry.parts, 'text').trim() === ''
                  ? "Stopped: thinking used up the model's context. A larger context or a thinking budget, in the model's settings, leaves room for the answer."
                  : "Stopped: the model's context is full"}
              </p>
            ) : entry.stats?.looped === true ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {entry.partial
                  ? 'Stopped: the model kept repeating itself'
                  : 'The model started repeating itself, and the repetitions were cut.'}
              </p>
            ) : (
              entry.partial && !entry.failed && <p className="mt-2 text-sm text-muted-foreground">Stopped</p>
            )}
            <AnswerActions
              parts={entry.parts}
              stats={entry.stats}
              time={entry.time}
              onRegenerate={idle && entry === last && !entry.failed ? onRegenerate : undefined}
              onSearchWeb={
                idle && entry === last && !entry.failed && !entry.search && searchable(entry.runId)
                  ? onSearchWeb
                  : undefined
              }
              onBranch={entry.failed || !onBranch ? undefined : () => onBranch(entry.seq)}
            />
          </AnswerBlock>
        )
      case 'summary':
        return (
          <SummaryLine
            text={entry.text}
            focus={entry.focus}
            tokensBefore={entry.tokensBefore}
            tokensAfter={entry.tokensAfter}
          />
        )
      case 'summarising':
        return (
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            Summarising earlier messages…
            <span className="h-px flex-1 bg-border" />
          </div>
        )
      case 'live':
        return (
          <LiveEntry
            runId={entry.runId}
            view={view}
            model={model}
            modelLoading={modelLoading}
            final={entry.final}
          />
        )
      case 'notice':
        return entry.notice === 'interrupted' ? (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span>Cut off when OpenVatra stopped</span>
            <Button variant="outline" size="sm" onClick={() => onContinue(entry.runId)}>
              Continue
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span className="text-destructive select-text">{entry.error.message}</span>
            {settingsFixes.has(entry.error.code) && (
              <Button variant="outline" size="sm" onClick={onOpenModelSettings}>
                Open model settings
              </Button>
            )}
            {entry.error.code === 'model_load_failed' && core.openCoreLog && (
              // A failure is already logged by main, which falls back to Explorer: nothing to show here.
              <Button variant="outline" size="sm" onClick={() => core.openCoreLog?.().catch(() => undefined)}>
                Open log
              </Button>
            )}
            {idle && entry === last && !entry.compact && (
              <Button variant="outline" size="sm" onClick={onRegenerate}>
                Retry
              </Button>
            )}
          </div>
        )
    }
  }

  return (
    <>
      <AttachmentPreview image={previewing} onClose={() => setPreviewing(null)} />
      {start > 0 && <div ref={sentinel} aria-hidden />}
      {/* A layer of its own: a slide that only moves the column needn't draw its text again at each step. */}
      <div data-glide="" className="mx-auto flex w-full max-w-[720px] flex-col gap-6 will-change-transform">
        {start === 0 && header}
        {entries.slice(start).map((entry, index) => (
          // Off-screen turns skip layout and paint: the sidebar's slide and window resizes change the column's
          // width every frame, which would otherwise re-wrap and repaint the whole chat. `auto` keeps each turn's
          // last measured height, so the scroll height stays put.
          <div
            key={entry.key}
            data-entry={entry.key}
            className={cn(
              'group/message transition-opacity duration-200 ease-(--panel-ease) [contain-intrinsic-size:auto_400px] [content-visibility:auto]',
              // The buttons under an editor are 4 px further from the bubble than the icons are.
              editing === entry.key && '-mb-1',
              editedAt >= 0 && start + index > editedAt && 'opacity-40'
            )}
          >
            {render(entry)}
          </div>
        ))}
      </div>
    </>
  )
}

// Outside the hook: the element is the caller's, the hook only scrolls it.
function keepFromEnd(el: HTMLElement, distance: number): void {
  el.scrollTop = el.scrollHeight - distance
}

/**
 * Renders a long chat from its end: the latest batch first, the one before it each time the reader scrolls near
 * the top. The first rendered entry is kept by key, so new turns and edits at the end leave the window's top
 * where it is. Without IntersectionObserver nothing could load more, so everything renders.
 */
function useWindow(
  entries: TranscriptEntry[],
  scroller: React.RefObject<HTMLElement | null> | undefined,
  reveal: string | null
): { start: number; sentinel: React.RefObject<HTMLDivElement | null> } {
  const windowed = typeof IntersectionObserver !== 'undefined'
  const [firstKey, setFirstKey] = useState<string | null>(null)
  const found = firstKey === null ? -1 : entries.findIndex((entry) => entry.key === firstKey)
  // Not set yet, or its entry is gone (rewound): start from the latest batch again.
  let start = !windowed ? 0 : found >= 0 ? found : batchStart(entries, entries.length)
  // A reveal above the window grows it by whole batches, so scrolling up keeps loading from there.
  const revealAt = windowed && reveal !== null ? entries.findIndex((entry) => entry.key === reveal) : -1
  while (revealAt >= 0 && start > revealAt) start = batchStart(entries, start)
  const startKey = entries[start]?.key ?? null
  if (windowed && startKey !== firstKey) setFirstKey(startKey)

  const sentinel = useRef<HTMLDivElement>(null)
  // The distance from the content's end to the view's top, taken before a batch mounts above, restored after.
  const fromEnd = useRef<number | null>(null)

  useLayoutEffect(() => {
    const el = scroller?.current
    if (fromEnd.current === null || !el) return
    keepFromEnd(el, fromEnd.current)
    fromEnd.current = null
  }, [start, scroller])

  useEffect(() => {
    const target = sentinel.current
    if (!target || !windowed) return
    const observer = new IntersectionObserver(
      (seen) => {
        if (!seen.some((entry) => entry.isIntersecting)) return
        const el = scroller?.current
        if (el) fromEnd.current = el.scrollHeight - el.scrollTop
        setFirstKey(entries[batchStart(entries, start)].key)
      },
      { root: scroller?.current ?? null, rootMargin: preload }
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [entries, start, scroller, windowed])

  return { start, sentinel }
}
