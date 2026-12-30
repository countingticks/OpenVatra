import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Attachment, PromptItem, Quote } from '@app/core/generated'
import { findNames } from '@app/lib/promptNames'
import { cn } from '@app/lib/utils'
import { Button } from '@app/ui/button'
import { Hint } from '@app/ui/Hint'
import { markedLine } from '@app/ui/markedLine'
import { MarkedField } from '@app/ui/MarkedField'
import { AttachmentPreview } from './AttachmentPreview'
import { FileChip } from './FileChip'
import { QuoteBlock } from './QuoteBlock'
import { SlashMenu } from './SlashMenu'
import { useHandScroll } from './useHandScroll'
import { useSlashMenu } from './useSlashMenu'

/** A message edited in its own bubble: Enter sends, Shift+Enter breaks the line, Esc cancels. */
export function InputEditor({
  text,
  quotes,
  attachments,
  prompts,
  onSlash,
  scroller,
  onSend,
  onCancel
}: {
  text: string
  quotes: Quote[]
  attachments: Attachment[]
  /** The saved prompts that count now, whatever the message was sent with; undefined while they aren't known. */
  prompts?: readonly PromptItem[]
  /** The caret has just come into a `/word`. */
  onSlash?(): void
  /** The element the transcript scrolls in. */
  scroller?: React.RefObject<HTMLElement | null>
  /** Rejects with an `Error` whose message can be shown. */
  onSend(text: string, quotes: Quote[], attachments: string[]): Promise<void>
  onCancel(): void
}): React.JSX.Element {
  const [value, setValue] = useState(text)
  const [kept, setKept] = useState(quotes)
  const [files, setFiles] = useState(attachments)
  const [previewing, setPreviewing] = useState<Attachment | null>(null)
  const [pending, setPending] = useState(false)
  /** Why it wasn't sent, until the text changes or it is sent again. */
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const bubble = useRef<HTMLDivElement>(null)

  const change = (next: string): void => {
    setValue(next)
    setProblem(null)
  }
  const slash = useSlashMenu({ text: value, field, prompts, onChange: change, onSlash })
  const promptNames = prompts?.map((prompt) => prompt.name) ?? []
  useHandScroll({ scroller, field, text: value, active: slash.menu !== null, onScroll: slash.close })

  // Before the first paint, and without a scroll: opening moves nothing.
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // A field that is disabled loses the focus; without it Enter and Esc would do nothing.
  useLayoutEffect(() => {
    if (!pending && document.activeElement === document.body) field.current?.focus({ preventScroll: true })
  }, [pending])

  const sendable = value.trim() !== '' || kept.some((quote) => quote.reply) || files.length > 0

  function send(): void {
    if (pending || !sendable) return
    setPending(true)
    setProblem(null)
    // On failure the editor stays open with its text; the caller has logged the error.
    onSend(
      value,
      kept,
      files.map((file) => file.id)
    ).catch((refused: Error) => {
      setPending(false)
      setProblem(refused.message)
    })
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex max-w-[80%] gap-2 overflow-x-auto pb-1">
          {files.map((file) => (
            <li key={file.id} className="shrink-0">
              <FileChip
                attachment={file}
                name={file.name}
                status="done"
                onOpen={file.kind === 'image' ? () => setPreviewing(file) : undefined}
                onRemove={pending ? undefined : () => setFiles(files.filter((x) => x.id !== file.id))}
              />
            </li>
          ))}
        </ul>
      )}
      {/* The sent bubble's looks, with a ring inside it: the entry would cut off one outside. */}
      <div
        ref={bubble}
        className="max-w-[80%] min-w-[72px] animate-[edit-ring_200ms_var(--panel-ease)] rounded-2xl bg-bubble px-4 py-2.5 text-[15px] leading-[1.55] wrap-break-word whitespace-pre-wrap shadow-[inset_0_0_0_1px_var(--border-strong)] select-text"
      >
        {kept.map((quote, index) => (
          <div key={index} className="relative">
            <QuoteBlock text={quote.text} />
            {quote.reply && <p className="mb-2 whitespace-pre-wrap">{quote.reply}</p>}
            <Hint label="Remove quote">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove quote"
                disabled={pending}
                onClick={() => setKept(kept.filter((_, at) => at !== index))}
                className="absolute top-0 -right-4 size-5"
              >
                <X aria-hidden className="size-3.5" />
              </Button>
            </Hint>
          </div>
        ))}
        <MarkedField
          ref={field}
          aria-label="Edit message"
          value={value}
          marks={findNames(value, promptNames)}
          measured={slash.menu !== null}
          disabled={pending}
          {...slash.fieldProps}
          onChange={(event) => {
            slash.typed(event.target)
            change(event.target.value)
          }}
          // The menu lies over the chat, so it goes with the focus; a blur of the window alone leaves it on the field.
          onBlur={() => {
            if (document.activeElement !== field.current) slash.close()
          }}
          onKeyDown={(event) => {
            // An input method's keys are its own; Esc there drops what is composed, not the edit.
            if (event.nativeEvent.isComposing || slash.keyDown(event)) return
            if (event.key === 'Escape') {
              event.preventDefault()
              onCancel()
            } else if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              send()
            }
          }}
          className={cn(
            // The bubble is as wide as the text, and the layer's text, cut in pieces at the names, is a fraction of a pixel
            // wider: without the half pixel its last word goes to a line nobody sees.
            'field-sizing-content block w-[calc(100%+0.5px)] resize-none overflow-hidden bg-transparent p-0 text-[15px] leading-[1.55] wrap-break-word outline-none',
            pending && 'opacity-60'
          )}
        />
      </div>
      {slash.menu && (
        <SlashMenu
          {...slash.menu}
          beside={{
            field: bubble,
            scroller,
            line: () => field.current && markedLine(field.current, field.current.selectionEnd)
          }}
        />
      )}
      <div className="mt-1 flex max-w-full items-center justify-end gap-2">
        {problem !== null && (
          <p role="alert" className="min-w-0 text-xs text-destructive select-text">
            {problem}
          </p>
        )}
        <Button variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={pending || !sendable} onClick={send}>
          Send
        </Button>
      </div>
      <AttachmentPreview image={previewing} onClose={() => setPreviewing(null)} />
    </div>
  )
}
