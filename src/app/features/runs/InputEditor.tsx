import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Attachment, PromptItem, Quote } from '@app/core/generated'
import { findNames } from '@app/lib/promptNames'
import { Button } from '@app/ui/button'
import { Hint } from '@app/ui/Hint'
import { markedLine } from '@app/ui/markedLine'
import { MarkedField } from '@app/ui/MarkedField'
import { FileChip } from './FileChip'
import { QuoteBlock } from './QuoteBlock'
import { SlashMenu } from './SlashMenu'
import { useHandScroll } from './useHandScroll'
import { useSlashMenu } from './useSlashMenu'

/** A message edited in place: Enter sends, Shift+Enter breaks the line, Esc cancels. */
export function InputEditor({
  text,
  quotes,
  attachments,
  after,
  prompts,
  onSlash,
  scroller,
  onSend,
  onCancel
}: {
  text: string
  quotes: Quote[]
  attachments: Attachment[]
  /** Messages that sending removes (messagesAfter); 0 shows no hint. */
  after: number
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
  const [pending, setPending] = useState(false)
  /** Why it wasn't sent, until the text changes or it is sent again. */
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  const change = (next: string): void => {
    setValue(next)
    setProblem(null)
  }
  const slash = useSlashMenu({ text: value, field, prompts, onChange: change, onSlash })
  const promptNames = prompts?.map((prompt) => prompt.name) ?? []
  useHandScroll({ scroller, field, text: value, active: slash.menu !== null, onScroll: slash.close })

  useEffect(() => {
    const el = field.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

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
    <div className="flex w-full max-w-[80%] flex-col items-end gap-2 self-end">
      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex max-w-full gap-2 overflow-x-auto pb-1">
          {files.map((file) => (
            <li key={file.id} className="shrink-0">
              <FileChip
                attachment={file}
                name={file.name}
                status="done"
                onRemove={pending ? undefined : () => setFiles(files.filter((x) => x.id !== file.id))}
              />
            </li>
          ))}
        </ul>
      )}
      {kept.map((quote, index) => (
        <div key={index} className="flex w-full items-start gap-1">
          <div className="min-w-0 flex-1 [&_button]:line-clamp-2 [&_button]:mb-0">
            <QuoteBlock text={quote.text} />
            {quote.reply && (
              <p className="mb-0 text-sm whitespace-pre-wrap text-muted-foreground">{quote.reply}</p>
            )}
          </div>
          <Hint label="Remove quote">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove quote"
              disabled={pending}
              onClick={() => setKept(kept.filter((_, at) => at !== index))}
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
        rows={Math.min(8, Math.max(2, value.split('\n').length))}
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
        className="block w-full resize-none rounded-[inherit] border border-input bg-transparent px-4 py-2.5 text-[15px] leading-[1.55] outline-none"
        frameClassName="w-full rounded-2xl bg-bubble"
      />
      {slash.menu && (
        <SlashMenu
          {...slash.menu}
          beside={{
            field,
            scroller,
            line: () => field.current && markedLine(field.current, field.current.selectionEnd)
          }}
        />
      )}
      {problem !== null && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {after > 0 && (
        <p className="text-xs text-muted-foreground">
          {after === 1
            ? 'Sending removes the message after it.'
            : `Sending removes the ${after} messages after it.`}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={pending} onClick={send}>
          Send
        </Button>
      </div>
    </div>
  )
}
