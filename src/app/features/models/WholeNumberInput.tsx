import { useId, useState } from 'react'
import { parseWhole } from './modelText'

interface WholeNumberInputProps {
  /** The box's accessible name. */
  label: string
  stored: number | undefined
  /** What the box starts with: the stored number, else a starting point. */
  initial: number
  min: number
  max: number
  /** Numbers the box offers as it is typed in; no list without them. */
  suggestions?: readonly number[]
  onCommit: (next: number) => void
  /** Called as the box changes, with the typed number when it is valid, so a hint can follow before it is saved. */
  onDraft?: (next: number | undefined) => void
}

/**
 * A box for a whole number inside a range, saved when it commits (blur when changed, or Enter), so typing "4096" does
 * not save "4" first. Escape undoes the typing without closing the dialog.
 */
export function WholeNumberInput({
  label,
  stored,
  initial,
  min,
  max,
  suggestions,
  onCommit,
  onDraft
}: WholeNumberInputProps): React.JSX.Element {
  const [draft, setDraft] = useState(String(initial))
  const [invalid, setInvalid] = useState(false)
  const inputId = useId()
  const listId = `${inputId}-sizes`
  const messageId = `${inputId}-message`

  function change(text: string): void {
    setDraft(text)
    setInvalid(false)
    onDraft?.(parseWhole(text, min, max))
  }

  /** Leaving the box untouched saves nothing; Enter saves what is shown. */
  function commit(explicit: boolean): void {
    const size = parseWhole(draft, min, max)
    setInvalid(size === undefined)
    if (size === undefined || size === stored) return
    if (explicit || String(size) !== String(initial)) onCommit(size)
  }

  return (
    <>
      <input
        id={inputId}
        type="text"
        inputMode="numeric"
        aria-label={label}
        list={suggestions ? listId : undefined}
        value={draft}
        onChange={(event) => change(event.target.value)}
        onBlur={() => commit(false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(true)
          if (event.key === 'Escape') {
            // The dialog would close on Escape; here it only undoes the typing.
            event.stopPropagation()
            change(String(initial))
          }
        }}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? messageId : undefined}
        className="h-7 w-40 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive"
      />
      {suggestions && (
        <datalist id={listId}>
          {suggestions.map((size) => (
            <option key={size} value={size} />
          ))}
        </datalist>
      )}
      {invalid && (
        <p id={messageId} className="text-xs text-destructive">
          A whole number from {min} to {max}.
        </p>
      )}
    </>
  )
}
