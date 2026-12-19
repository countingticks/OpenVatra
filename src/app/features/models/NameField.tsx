import { useId, useState } from 'react'
import { SettingRow } from '@app/ui/SettingRow'
import { failureReason } from './modelText'

/** The longest name core takes (llamacpp.MaxNameRunes). */
const nameMax = 100

interface NameFieldProps {
  /** The name the model goes by now. */
  name: string
  /** The name the user gave it; undefined when it goes by its own. */
  custom: string | undefined
  /** Called with a new name, or undefined to go back to the model's own; a rejection is shown. */
  onCommit: (next: string | undefined) => Promise<void>
}

/**
 * The model's name, to change in place. Saved on blur or Enter; Escape undoes the typing without closing the
 * dialog, and an emptied box brings back the model's own name.
 */
export function NameField({ name, custom, onCommit }: NameFieldProps): React.JSX.Element {
  const value = custom ?? name
  const [draft, setDraft] = useState(value)
  // The model's own name comes back with core's next list, after the box was emptied: follow it, never over typing.
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    if (draft === shown) setDraft(value)
  }
  const [error, setError] = useState<string>()
  const labelId = useId()
  const messageId = useId()

  function commit(): void {
    const text = draft.trim()
    setDraft(text || value)
    if (text === value || (text === '' && custom === undefined)) return
    onCommit(text || undefined).catch((reason: unknown) => setError(failureReason(reason)))
  }

  return (
    <SettingRow
      label="Model name"
      labelId={labelId}
      hintId={messageId}
      message={error ? { text: error, role: 'alert', tone: 'destructive' } : undefined}
    >
      <input
        type="text"
        value={draft}
        maxLength={nameMax}
        spellCheck={false}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(undefined)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            event.stopPropagation()
            setDraft(value)
            setError(undefined)
          }
        }}
        aria-labelledby={labelId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? messageId : undefined}
        className="h-8 w-[300px] rounded-md border border-input bg-transparent px-2.5 text-right text-[13px] outline-none aria-invalid:border-destructive"
      />
    </SettingRow>
  )
}
