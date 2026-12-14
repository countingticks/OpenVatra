import { useId, useState } from 'react'
import { WholeNumberInput } from './WholeNumberInput'
import { SegmentedControl } from '@app/ui/SegmentedControl'

const modes = [
  { value: 'unlimited', label: 'Unlimited' },
  { value: '1024', label: '1k' },
  { value: '4096', label: '4k' },
  { value: '16384', label: '16k' },
  { value: 'custom', label: 'Custom' }
] as const
type Mode = (typeof modes)[number]['value']

const budgetMax = 32768
/** What Custom starts from when no number is stored. */
const customStart = 2048

interface ThinkingBudgetFieldProps {
  /** The stored budget in tokens; absent or null means Unlimited. */
  value: number | null | undefined
  /** Called with a new budget, or undefined for Unlimited. */
  onCommit: (next: number | undefined) => void
}

/** The mode a stored budget is shown as: a preset's segment, or Custom for any other number, 0 included. */
function modeOf(value: number | null | undefined): Mode {
  if (typeof value !== 'number') return 'unlimited'
  return modes.find((mode) => mode.value === String(value))?.value ?? 'custom'
}

/**
 * How many tokens the model may think before it answers: Unlimited, a preset, or a number saved when its box commits.
 * Custom stays shown while the user is in it, as in the Context field.
 */
export function ThinkingBudgetField({ value, onCommit }: ThinkingBudgetFieldProps): React.JSX.Element {
  const labelId = useId()
  const problemId = useId()
  const [problem, setProblem] = useState<string>()
  const [inCustom, setInCustom] = useState(false)
  const stored = typeof value === 'number' ? value : undefined
  const mode = inCustom ? 'custom' : modeOf(value)

  function pick(next: Mode): void {
    setInCustom(next === 'custom')
    if (next === 'custom') return
    if (next === 'unlimited') {
      if (stored !== undefined) onCommit(undefined)
    } else {
      onCommit(Number(next))
    }
  }

  return (
    <div className="col-span-2 flex flex-col gap-1">
      <span id={labelId} className="text-xs leading-none font-medium">
        Thinking budget
      </span>
      <SegmentedControl labelledBy={labelId} value={mode} options={modes} onChange={pick} />
      {mode === 'custom' && (
        <WholeNumberInput
          key={stored ?? 'none'}
          label="Thinking budget in tokens"
          min={0}
          max={budgetMax}
          unit="tokens"
          stored={stored}
          initial={stored ?? customStart}
          onCommit={(budget) => {
            setInCustom(true)
            onCommit(budget)
          }}
          onProblem={setProblem}
          describedBy={problemId}
        />
      )}
      {problem && (
        <p id={problemId} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        How many tokens the model may think before it has to answer. Counts from the next answer, with no
        reload.
      </p>
    </div>
  )
}
