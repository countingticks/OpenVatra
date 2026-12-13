import { useId } from 'react'
import type { ModelOptions } from '@app/core/generated'
import { SegmentedControl } from '@app/ui/SegmentedControl'

const modes = [
  { value: 'auto', label: 'Auto' },
  { value: 'f16', label: 'Full' },
  { value: 'q8_0', label: 'Half' },
  { value: 'q4_0', label: 'Quarter' }
] as const

interface KVCacheFieldProps {
  value: ModelOptions['kvCache']
  hint: string
  /** The chosen cache type, or undefined for Auto (the stored key is removed). */
  onChange: (next: 'f16' | 'q8_0' | 'q4_0' | undefined) => void
}

/** How exactly the model's memory of the chat is kept: a smaller cache leaves room for a longer context. */
export function KVCacheField({ value, hint, onChange }: KVCacheFieldProps): React.JSX.Element {
  const labelId = useId()
  return (
    <div className="col-span-2 flex flex-col gap-1">
      <span id={labelId} className="text-xs leading-none font-medium">
        KV cache
      </span>
      <SegmentedControl
        labelledBy={labelId}
        value={value ?? 'auto'}
        options={modes}
        onChange={(next) => onChange(next === 'auto' ? undefined : next)}
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}
