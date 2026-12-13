import { useState } from 'react'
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
    <div className="flex flex-col gap-2.5 border-b border-border py-4">
      <div className="flex items-center justify-between gap-5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm leading-none font-medium">VRAM to keep free</span>
          <p className="text-[12.5px] text-muted-foreground">
            For other programs, when a model loads. A loaded model reloads with its next message.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 [&>p]:order-last [&>p]:basis-full [&>p]:text-right">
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
      </div>
      {saveProblem && (
        <p role="alert" className="text-[12.5px] text-destructive">
          {saveProblem}
        </p>
      )}
    </div>
  )
}
