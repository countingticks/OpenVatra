import { useEffect, useRef, useState } from 'react'

const maxLength = 4000
// The counter appears only when the limit is near, so a short text carries no clutter.
const counterFrom = 3500

/**
 * A text box for instructions. It keeps its own text while focused and hands it over on blur, or when it is
 * taken away while edited, only when it changed; a new `value` replaces the text when the box is not being edited.
 */
export function InstructionsField({
  id,
  value,
  onCommit,
  describedBy
}: {
  id: string
  value: string
  onCommit(text: string): void
  describedBy?: string
}): React.JSX.Element {
  const [draft, setDraft] = useState<{ text: string; from: string } | null>(null)
  const [focused, setFocused] = useState(false)
  // Derived, not synced in an effect: the draft stands while the box is focused or until `value` moves on from
  // what it was when typing began (the save came back), so the text does not flicker back to the old value.
  const text = draft !== null && (focused || draft.from === value) ? draft.text : value
  const counterId = `${id}-count`

  // A page left by the keyboard takes the box away without a blur. Kept for the clean-up: what isn't handed over yet.
  const unsaved = useRef<string | null>(null)
  const commit = useRef(onCommit)
  useEffect(() => {
    commit.current = onCommit
  })
  useEffect(
    () => () => {
      if (unsaved.current !== null) commit.current(unsaved.current)
      unsaved.current = null
    },
    []
  )

  return (
    <>
      <textarea
        id={id}
        value={text}
        maxLength={maxLength}
        aria-describedby={
          [describedBy, text.length > counterFrom ? counterId : undefined].filter(Boolean).join(' ') ||
          undefined
        }
        onFocus={() => setFocused(true)}
        onChange={(event) => {
          const typed = event.target.value
          unsaved.current = typed === value ? null : typed
          setDraft({ text: typed, from: value })
        }}
        onBlur={() => {
          setFocused(false)
          unsaved.current = null
          if (text !== value) onCommit(text)
        }}
        // No focus ring: the owner wants only the caret. It starts at 100px, grows with its text, then scrolls.
        className="block max-h-[260px] min-h-[100px] w-full resize-y rounded-md border border-input bg-transparent px-2.5 py-1.5 text-[13px] leading-[1.6] outline-none field-sizing-content"
      />
      {text.length > counterFrom && (
        <p
          id={counterId}
          aria-live="polite"
          className="text-right text-xs text-muted-foreground tabular-nums"
        >
          {text.length.toLocaleString('en-US')} / {maxLength.toLocaleString('en-US')}
        </p>
      )}
    </>
  )
}
