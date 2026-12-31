import { useId, useState } from 'react'
import { useCommitOnUnmount } from '@app/lib/useCommitOnUnmount'
import { showMessage } from '@app/ui/messages'
import { SettingRow } from '@app/ui/SettingRow'
import { failureReason } from './modelText'
import { splitArgs } from '@shared/args'

interface ArgsFieldProps {
  label: string
  /** The saved text; the box starts from it. */
  value: string
  placeholder: string
  /** Called with the trimmed text, only when it splits cleanly and differs from `value`; a rejection is shown. */
  onCommit: (text: string) => Promise<void>
}

/**
 * A llama-server arguments box. Saved when it loses focus, so typing "-c 40" doesn't save "-c 4" first, and when it
 * is taken away while edited; text that doesn't split (open quote, a flag OpenVatra sets itself) or that core refuses
 * is explained in the row and the text stays; the next edit clears the message.
 */
export function ArgsField({ label, value, placeholder, onCommit }: ArgsFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  // The saved text can arrive after the box mounted (the row is always mounted, the config may answer late): follow
  // it while the box still shows the old one, never over what the user typed.
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    if (draft === shown) setDraft(value)
  }
  const [error, setError] = useState<string>()
  const labelId = useId()
  const messageId = useId()

  // Taken away while edited: what leaving the box does, but the row is gone, so a refusal is a message.
  const noteUnsaved = useCommitOnUnmount((typed) => {
    const result = splitArgs(typed)
    if (!result.ok) {
      return showMessage({ text: `${label} weren't saved. ${result.error}`, error: true })
    }
    const text = typed.trim()
    if (text === value) return
    onCommit(text).catch((reason: unknown) =>
      showMessage({ text: `${label} weren't saved: ${failureReason(reason)}`, error: true })
    )
  })

  function commit(): void {
    noteUnsaved(null)
    const result = splitArgs(draft)
    setError(result.ok ? undefined : result.error)
    if (!result.ok) return
    const text = draft.trim()
    if (text !== value) onCommit(text).catch((reason: unknown) => setError(failureReason(reason)))
  }

  return (
    <SettingRow
      label={label}
      labelId={labelId}
      hintId={messageId}
      message={error ? { text: error, role: 'alert', tone: 'destructive' } : undefined}
    >
      <textarea
        value={draft}
        onChange={(event) => {
          noteUnsaved(event.target.value)
          setDraft(event.target.value)
          setError(undefined)
        }}
        onBlur={commit}
        rows={1}
        spellCheck={false}
        placeholder={placeholder}
        aria-labelledby={labelId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? messageId : undefined}
        className="max-h-[120px] min-h-8 w-[300px] resize-none rounded-md border border-input bg-transparent px-2.5 py-1.5 font-mono text-xs field-sizing-content caret-foreground outline-none aria-invalid:border-destructive"
      />
    </SettingRow>
  )
}
