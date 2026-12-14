import { useId, useMemo, useState } from 'react'
import { contextOptions, shownContext } from './contextOptions'
import { contextMin, shortContext } from './modelText'
import { WholeNumberInput } from './WholeNumberInput'
import { Dropdown, type DropdownOption } from '@app/ui/Dropdown'
import { SettingRow } from '@app/ui/SettingRow'

/** What Custom starts from when nothing is stored and core has not said what Auto picks. */
const fallbackStart = 16384

interface ContextFieldProps {
  /** The stored size; absent or null means Auto. */
  value: number | null | undefined
  /** The most the model supports; null when unknown. */
  maxContext: number | null
  /** The size Auto would use; undefined until core has said. */
  autoContext: number | undefined
  /** Called with a new size, or undefined for Auto. */
  onCommit: (next: number | undefined) => void
  /** Called as the box changes, with the typed size when it is valid, so the memory line can follow before it is saved. */
  onDraft?: (size: number | undefined) => void
}

/** The mode a size is shown as: a preset, or Custom for any other number. */
function modeOf(size: number | undefined, presets: readonly number[]): string {
  if (size === undefined) return 'auto'
  return presets.includes(size) ? String(size) : 'custom'
}

/**
 * The context size: Auto, a preset, or a number saved when its box commits (so typing "4096" does not save "4"
 * first). Custom stays shown while the user is in it, even when the typed size equals a preset.
 */
export function ContextField({
  value,
  maxContext,
  autoContext,
  onCommit,
  onDraft
}: ContextFieldProps): React.JSX.Element {
  const labelId = useId()
  const problemId = useId()
  const [problem, setProblem] = useState<string>()
  const [inCustom, setInCustom] = useState(false)
  // Custom was just chosen: its box takes the focus; one that Custom shows for a stored size does not.
  const [fresh, setFresh] = useState(false)
  const stored = typeof value === 'number' ? value : undefined
  const limits = useMemo(() => contextOptions(maxContext), [maxContext])
  // The field works from what it shows (the stored size held at the maximum), never rewriting the stored one.
  const shown = shownContext(value, limits)
  const mode = inCustom && limits.custom ? 'custom' : modeOf(shown, limits.presets)
  const options = useMemo<DropdownOption<string>[]>(
    () => [
      {
        value: 'auto',
        label: 'Auto',
        note: autoContext === undefined ? undefined : shortContext(autoContext)
      },
      ...limits.presets.map((size) => ({ value: String(size), label: shortContext(size) })),
      ...(limits.custom
        ? [
            {
              value: 'custom',
              label: 'Custom',
              note: maxContext === null ? undefined : `up to ${shortContext(limits.limit)}`
            }
          ]
        : [])
    ],
    [limits, autoContext, maxContext]
  )

  function pick(next: string): void {
    setProblem(undefined)
    onDraft?.(undefined)
    setInCustom(next === 'custom')
    setFresh(next === 'custom')
    if (next === 'custom') return
    if (next === 'auto') {
      // Nothing stored means Auto is already what applies; saving would only rewrite the same options.
      if (stored !== undefined) onCommit(undefined)
    } else {
      onCommit(Number(next))
    }
  }

  return (
    <SettingRow
      label="Context"
      labelId={labelId}
      hintId={problemId}
      message={problem ? { text: problem, role: 'alert', tone: 'destructive' } : undefined}
    >
      <div className="flex items-center gap-1">
        {mode === 'custom' && limits.custom && (
          <WholeNumberInput
            key={shown ?? 'auto'}
            label="Context size in tokens"
            min={contextMin}
            max={limits.limit}
            unit="tokens"
            stored={shown}
            initial={shown ?? Math.min(autoContext ?? fallbackStart, limits.limit)}
            selectOnMount={fresh}
            onCommit={(size) => {
              setInCustom(true)
              setFresh(false)
              onCommit(size)
            }}
            onDraft={onDraft}
            onProblem={setProblem}
            describedBy={problemId}
          />
        )}
        <Dropdown labelledBy={labelId} value={mode} options={options} onChange={pick} />
      </div>
    </SettingRow>
  )
}
