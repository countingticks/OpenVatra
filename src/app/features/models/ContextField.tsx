import { useId, useMemo, useState } from 'react'
import { contextOptions, shownContext } from './contextOptions'
import { contextMin } from './modelText'
import { WholeNumberInput } from './WholeNumberInput'
import { SegmentedControl } from '@app/ui/SegmentedControl'

const presetLabels: Record<number, string> = { 16384: '16k', 32768: '32k', 65536: '64k' }
type Mode = string

interface ContextFieldProps {
  /** The stored size; absent or null means Auto. */
  value: number | null | undefined
  /** The most the model supports; null when unknown. */
  maxContext: number | null
  /** The size Auto would pick: what Custom starts from. */
  auto: number
  /** Called with a new size, or undefined for Auto. */
  onCommit: (next: number | undefined) => void
  /** Called as the box changes, with the typed size when it is valid, so the hint can follow before it is saved. */
  onDraft?: (size: number | undefined) => void
}

/** The mode a size is shown as: a preset's segment, or Custom for any other number. */
function modeOf(size: number | undefined, presets: readonly number[]): Mode {
  if (size === undefined) return 'auto'
  return presets.includes(size) && size in presetLabels ? String(size) : 'custom'
}

/**
 * The context size: Auto, a preset, or a number saved when the box commits (so typing "4096" does not save "4"
 * first). Custom stays shown while the user is in it, even when the typed size equals a preset.
 */
export function ContextField({
  value,
  maxContext,
  auto,
  onCommit,
  onDraft
}: ContextFieldProps): React.JSX.Element {
  const labelId = useId()
  const problemId = useId()
  const [problem, setProblem] = useState<string>()
  const [inCustom, setInCustom] = useState(false)
  const stored = typeof value === 'number' ? value : undefined
  const limits = useMemo(() => contextOptions(maxContext), [maxContext])
  // The field works from what it shows (the stored size held at the maximum), never rewriting the stored one.
  const shown = shownContext(value, limits)
  const mode = inCustom && limits.custom ? 'custom' : modeOf(shown, limits.presets)
  const options = useMemo(
    () => [
      { value: 'auto', label: 'Auto' },
      ...limits.presets
        .filter((size) => size in presetLabels)
        .map((size) => ({ value: String(size), label: presetLabels[size] ?? '' })),
      ...(limits.custom ? [{ value: 'custom', label: 'Custom' }] : [])
    ],
    [limits]
  )

  function pick(next: Mode): void {
    setInCustom(next === 'custom')
    if (next === 'custom') return
    if (next === 'auto') {
      // Nothing stored means Auto is already what applies; saving would only rewrite the same options.
      if (stored !== undefined) onCommit(undefined)
    } else {
      onCommit(Number(next))
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <span id={labelId} className="text-xs leading-none font-medium">
        Context
      </span>
      <SegmentedControl labelledBy={labelId} value={mode} options={options} onChange={pick} />
      {mode === 'custom' && limits.custom && (
        <WholeNumberInput
          key={shown ?? 'auto'}
          label="Context size in tokens"
          min={contextMin}
          max={limits.limit}
          unit="tokens"
          stored={shown}
          initial={shown ?? Math.min(auto, limits.limit)}
          onCommit={(size) => {
            setInCustom(true)
            onCommit(size)
          }}
          onDraft={onDraft}
          onProblem={setProblem}
          describedBy={problemId}
        />
      )}
      {problem && (
        <p id={problemId} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}
