import { useId, useState } from 'react'
import { contextMax, contextMin } from './modelText'
import { WholeNumberInput } from './WholeNumberInput'
import { SegmentedControl } from '@app/ui/SegmentedControl'

const suggestions = [8192, 16384, 32768, 65536, 131072, 262144]
const modes = [
  { value: 'auto', label: 'Auto' },
  { value: '16384', label: '16k' },
  { value: '32768', label: '32k' },
  { value: '65536', label: '64k' },
  { value: 'custom', label: 'Custom' }
] as const
type Mode = (typeof modes)[number]['value']

interface ContextFieldProps {
  /** The stored size; absent or null means Auto. */
  value: number | null | undefined
  /** The size Auto would pick: what Custom starts from. */
  auto: number
  /** Called with a new size, or undefined for Auto. */
  onCommit: (next: number | undefined) => void
  /** Called as the box changes, with the typed size when it is valid, so the hint can follow before it is saved. */
  onDraft?: (size: number | undefined) => void
}

/** The mode a stored size is shown as: a preset's segment, or Custom for any other number. */
function modeOf(value: number | null | undefined): Mode {
  if (typeof value !== 'number') return 'auto'
  return modes.find((mode) => mode.value === String(value))?.value ?? 'custom'
}

/**
 * The context size: Auto, a preset, or a number saved when the box commits (so typing "4096" does not save "4"
 * first). Custom stays shown while the user is in it, even when the typed size equals a preset.
 */
export function ContextField({ value, auto, onCommit, onDraft }: ContextFieldProps): React.JSX.Element {
  const labelId = useId()
  const [inCustom, setInCustom] = useState(false)
  const stored = typeof value === 'number' ? value : undefined
  const mode = inCustom ? 'custom' : modeOf(value)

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
      <SegmentedControl labelledBy={labelId} value={mode} options={modes} onChange={pick} />
      {mode === 'custom' && (
        <WholeNumberInput
          key={stored ?? 'auto'}
          label="Context size in tokens"
          min={contextMin}
          max={contextMax}
          suggestions={suggestions}
          stored={stored}
          initial={stored ?? auto}
          onCommit={(size) => {
            setInCustom(true)
            onCommit(size)
          }}
          onDraft={onDraft}
        />
      )}
    </div>
  )
}
