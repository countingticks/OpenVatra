import { SettingGroup } from '@app/ui/SettingGroup'
import { EngineRow } from './EngineRow'
import { GpuMemory } from './GpuMemoryBlock'
import { useModels } from './useModels'
import { useSetup } from './useSetup'

/** The graphics card's memory and, with a card, the engine that runs on it. */
export function GpuSection({
  fresh
}: {
  /** `useFreshHardware().fresh`: the numbers are measured, not the stored ones. */
  fresh: boolean
}): React.JSX.Element | null {
  const { hardware } = useSetup()
  const models = useModels()
  if (!hardware) return null
  return (
    <SettingGroup>
      <GpuMemory hardware={hardware} models={models} fresh={fresh} />
      {hardware.gpu && <EngineRow gpu={hardware.gpu} />}
    </SettingGroup>
  )
}
