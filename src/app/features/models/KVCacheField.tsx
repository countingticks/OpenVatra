import { useId, useMemo } from 'react'
import type { ModelOptions } from '@app/core/generated'
import { Dropdown } from '@app/ui/Dropdown'
import { SettingRow } from '@app/ui/SettingRow'

interface KVCacheFieldProps {
  value: ModelOptions['kvCache']
  /** What Auto picks ("Half"); undefined until core has said. */
  autoCache: string | undefined
  /** The extra arguments set the cache, whatever is chosen here. */
  setByArguments: boolean
  /** The chosen cache type, or undefined for Auto (the stored key is removed). */
  onChange: (next: 'f16' | 'q8_0' | 'q4_0' | undefined) => void
}

/** How exactly the model's memory of the chat is kept: a smaller cache leaves room for a longer context. */
export function KVCacheField({
  value,
  autoCache,
  setByArguments,
  onChange
}: KVCacheFieldProps): React.JSX.Element {
  const labelId = useId()
  const hintId = useId()
  const options = useMemo(
    () => [
      { value: 'auto', label: 'Auto', note: autoCache },
      { value: 'f16', label: 'Full', note: 'most exact' },
      { value: 'q8_0', label: 'Half' },
      { value: 'q4_0', label: 'Quarter', note: 'may lose detail' }
    ],
    [autoCache]
  )
  return (
    <SettingRow
      label="KV cache"
      labelId={labelId}
      hintId={hintId}
      hint={setByArguments ? 'Your extra arguments set the cache' : undefined}
    >
      <Dropdown
        labelledBy={labelId}
        value={value ?? 'auto'}
        options={options}
        onChange={(next) => onChange(next === 'auto' ? undefined : (next as 'f16' | 'q8_0' | 'q4_0'))}
      />
    </SettingRow>
  )
}
