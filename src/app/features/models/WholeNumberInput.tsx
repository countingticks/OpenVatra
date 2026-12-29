import { useEffect, useRef, useState } from 'react'

interface WholeNumberInputProps {
  /** The box's accessible name. */
  label: string
  stored: number | undefined
  /** What the box starts with: the stored number, else a starting point. */
  initial: number
  min: number
  max: number
  /** The unit after the box, e.g. "tokens"; none, no text. */
  unit?: string
  /** Start focused with the number selected. */
  selectOnMount?: boolean
  onCommit: (next: number) => void
  /** Called as the box changes, with the typed number when it is valid, so a note can follow before it is saved. */
  onDraft?: (next: number | undefined) => void
  /**
   * "At least 2,048" when a commit is refused, "At most 40,960" when a typed number is lowered to the maximum,
   * undefined when that no longer holds; the user of the box shows it.
   */
  onProblem?: (problem: string | undefined) => void
  /** The id of the element that shows the problem. */
  describedBy?: string
}

/**
 * A box for a whole number inside a range, saved when it commits (blur when changed, or Enter), so typing "4096" does
 * not save "4" first. It takes digits only, stops at its maximum, and Escape undoes the typing without closing the
 * dialog. It says "At least …" for a number it refuses and "At most …" for one it lowers.
 */
export function WholeNumberInput({
  label,
  stored,
  initial,
  min,
  max,
  unit,
  selectOnMount,
  onCommit,
  onDraft,
  onProblem,
  describedBy
}: WholeNumberInputProps): React.JSX.Element {
  // The starting number is the one from mount: Auto's size may arrive later, which must not read as an edit.
  const [start] = useState(initial)
  const [draft, setDraft] = useState(String(start))
  const [invalid, setInvalid] = useState(false)
  // A typed number was lowered to the maximum, and the note saying so is up.
  const [lowered, setLowered] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!selectOnMount) return
    input.current?.focus()
    input.current?.select()
  }, [selectOnMount])

  function change(text: string): void {
    const trimmed = text.trim()
    // Anything but digits is refused whole, so a pasted "1,024" changes nothing.
    if (!/^\d*$/.test(trimmed)) return
    const over = trimmed !== '' && Number(trimmed) > max
    const capped = over ? String(max) : trimmed
    setDraft(capped)
    setInvalid(false)
    setLowered(over)
    onProblem?.(over ? `At most ${max.toLocaleString('en-US')}` : undefined)
    const size = capped === '' ? undefined : Number(capped)
    onDraft?.(size !== undefined && size >= min ? size : undefined)
  }

  /** Leaving the box untouched saves nothing; Enter saves what is shown. */
  function commit(explicit: boolean): void {
    if (draft === '') {
      setDraft(String(start))
      setInvalid(false)
      setLowered(false)
      onProblem?.(undefined)
      onDraft?.(start)
      return
    }
    const size = Number(draft)
    if (size < min) {
      setInvalid(true)
      onProblem?.(`At least ${min.toLocaleString('en-US')}`)
      return
    }
    // Only then: a refused save's message must not go when the box is only left.
    if (lowered) {
      setLowered(false)
      onProblem?.(undefined)
    }
    if (size === stored) return
    if (explicit || size !== start) onCommit(size)
  }

  return (
    <span className="inline-flex items-center gap-2">
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        aria-label={label}
        value={draft}
        onChange={(event) => change(event.target.value)}
        onBlur={() => commit(false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(true)
          if (event.key === 'Escape') {
            // The dialog would close on Escape; here it only undoes the typing.
            event.stopPropagation()
            setDraft(String(start))
            setInvalid(false)
            setLowered(false)
            onProblem?.(undefined)
            onDraft?.(start)
          }
        }}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid || lowered ? describedBy : undefined}
        className="h-8 max-w-[120px] min-w-[74px] rounded-md border border-input bg-transparent px-2.5 text-right text-[13px] font-medium tabular-nums outline-none field-sizing-content aria-invalid:border-destructive"
      />
      {unit && <span className="text-[12.5px] text-muted-foreground">{unit}</span>}
    </span>
  )
}
