import { useId } from 'react'
import type { ModelOptions } from '@app/core/generated'
import { SettingRow } from '@app/ui/SettingRow'
import { Switch } from '@app/ui/switch'

interface FasterAnswersProps {
  value: ModelOptions['speculative']
  /** 'off', or undefined for on (the stored key is removed). */
  onChange: (next: 'off' | undefined) => void
  /** Auto loads this model without speculation: it was slower on this PC. */
  turnedOff: boolean
}

/** Speculative decoding for this model: on lets core use it, off turns it off. */
export function FasterAnswers({ value, onChange, turnedOff }: FasterAnswersProps): React.JSX.Element {
  const controlId = useId()
  const hintId = useId()
  const on = value !== 'off'
  return (
    <SettingRow
      label="Faster answers"
      controlId={controlId}
      hintId={hintId}
      hint={on && turnedOff ? 'Off: slower on this PC' : 'Guesses ahead and checks'}
    >
      <Switch
        id={controlId}
        aria-describedby={hintId}
        checked={on}
        onCheckedChange={(checked) => onChange(checked ? undefined : 'off')}
      />
    </SettingRow>
  )
}
