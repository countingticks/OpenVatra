import { useId, useState } from 'react'
import { SettingRow } from '@app/ui/SettingRow'
import { WholeNumberInput } from './WholeNumberInput'
import { defaultVramHeadroomMiB } from './modelSettings'
import { useLlamacppSettings } from './useLlamacppSettings'

const headroomMax = 8192

/** How much graphics memory a model leaves free for other programs when it loads. */
export function VramHeadroom(): React.JSX.Element {
  const { value: settings, update } = useLlamacppSettings()
  // A refused entry and a refused save share the row's message; the newer one shows.
  const [problem, setProblem] = useState<string>()
  const messageId = useId()
  const stored = settings.vramHeadroomMiB ?? defaultVramHeadroomMiB

  function save(next: number): void {
    setProblem(undefined)
    // The default is stored as null: core keeps choosing it, so a later default of its own applies.
    update({ vramHeadroomMiB: next === defaultVramHeadroomMiB ? null : next }).catch((error: Error) =>
      setProblem(error.message)
    )
  }

  return (
    <SettingRow
      label="VRAM to keep free"
      hint="For other apps"
      hintId={messageId}
      message={problem ? { text: problem, role: 'alert', tone: 'destructive' } : undefined}
    >
      {/* The key shows core's number once it is saved. */}
      <WholeNumberInput
        key={stored}
        label="VRAM to keep free in MB"
        min={0}
        max={headroomMax}
        unit="MB"
        stored={stored}
        initial={stored}
        onCommit={save}
        onProblem={setProblem}
        describedBy={messageId}
      />
    </SettingRow>
  )
}
