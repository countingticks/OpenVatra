import { useState } from 'react'
import { SettingRow } from '@app/ui/SettingRow'
import { WholeNumberInput } from './WholeNumberInput'
import { defaultVramHeadroomMiB } from './modelSettings'
import { useLlamacppSettings } from './useLlamacppSettings'

const headroomMax = 8192

/** How much graphics memory a model leaves free for other programs when it loads. */
export function VramHeadroom(): React.JSX.Element {
  const { value: settings, update } = useLlamacppSettings()
  const [saveProblem, setSaveProblem] = useState<string>()
  const stored = settings.vramHeadroomMiB ?? defaultVramHeadroomMiB

  function save(next: number): void {
    setSaveProblem(undefined)
    // The default is stored as null: core keeps choosing it, so a later default of its own applies.
    update({ vramHeadroomMiB: next === defaultVramHeadroomMiB ? null : next }).catch((error: Error) =>
      setSaveProblem(error.message)
    )
  }

  return (
    <SettingRow
      label="VRAM to keep free"
      hint="For other apps"
      message={saveProblem ? { text: saveProblem, role: 'alert', tone: 'destructive' } : undefined}
    >
      <div className="flex flex-wrap items-center justify-end gap-x-2 [&>p]:order-last [&>p]:basis-full [&>p]:text-right">
        {/* The key shows core's number once it is saved. */}
        <WholeNumberInput
          key={stored}
          label="VRAM to keep free in MB"
          min={0}
          max={headroomMax}
          stored={stored}
          initial={stored}
          onCommit={save}
        />
        <span className="text-[12.5px] text-muted-foreground">MB</span>
      </div>
    </SettingRow>
  )
}
