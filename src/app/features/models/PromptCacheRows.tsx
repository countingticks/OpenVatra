import { useId, useState } from 'react'
import { Fold } from '@app/ui/Fold'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { Switch } from '@app/ui/switch'
import { WholeNumberInput } from './WholeNumberInput'
import { defaultKvDiskGiB } from './modelSettings'
import { useLlamacppSettings } from './useLlamacppSettings'

const kvDiskMin = 1
const kvDiskMax = 64

const alertOf = (text: string): RowMessage => ({ text, role: 'alert', tone: 'destructive' })

/** Settings › Models › Advanced: the experimental switch for prompt caches on disk, and their size while it is on. */
export function PromptCacheRows(): React.JSX.Element {
  const { value: settings, update } = useLlamacppSettings()
  const [switchProblem, setSwitchProblem] = useState<string>()
  // A refused entry and a refused save share the size row's message; the newer one shows.
  const [sizeProblem, setSizeProblem] = useState<string>()
  const ids = { switch: useId(), switchHint: useId(), sizeHint: useId() }
  const on = settings.kvDisk === true
  const storedGiB = settings.kvDiskGiB ?? defaultKvDiskGiB

  function saveSize(next: number): void {
    setSizeProblem(undefined)
    // The default is stored as null: core keeps choosing it, so a later default of its own applies.
    update({ kvDiskGiB: next === defaultKvDiskGiB ? null : next }).catch((error: Error) =>
      setSizeProblem(error.message)
    )
  }

  return (
    <>
      <SettingRow
        label="Chat cache on disk"
        hint="Experimental. Long chats open faster after a restart"
        hintId={ids.switchHint}
        controlId={ids.switch}
        message={switchProblem ? alertOf(switchProblem) : undefined}
      >
        <Switch
          id={ids.switch}
          aria-describedby={ids.switchHint}
          checked={on}
          onCheckedChange={(kvDisk) => {
            setSwitchProblem(undefined)
            // The size row goes with the switch's off state, so its refusal must not outlive it.
            setSizeProblem(undefined)
            update({ kvDisk }).catch((error: Error) => setSwitchProblem(error.message))
          }}
        />
      </SettingRow>

      <Fold open={on}>
        <SettingRow
          label="Chat cache size"
          hint="The oldest go first"
          hintId={ids.sizeHint}
          message={sizeProblem ? alertOf(sizeProblem) : undefined}
        >
          {/* The key shows core's number once it is saved. */}
          <WholeNumberInput
            key={storedGiB}
            label="Chat cache size in GB"
            min={kvDiskMin}
            max={kvDiskMax}
            unit="GB"
            stored={storedGiB}
            initial={storedGiB}
            onCommit={saveSize}
            onProblem={setSizeProblem}
            describedBy={ids.sizeHint}
          />
        </SettingRow>
      </Fold>
    </>
  )
}
