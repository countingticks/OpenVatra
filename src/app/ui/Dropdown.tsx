import { useId } from 'react'
import { Select } from '@base-ui/react/select'
import { ChevronDown } from 'lucide-react'
import { cn } from '@app/lib/utils'

export interface DropdownOption<T extends string> {
  value: T
  label: string
  /** One or two words on the right of the option's line, only where they help. */
  note?: string
}

export interface DropdownProps<T extends string> {
  value: T
  options: readonly DropdownOption<T>[]
  onChange: (value: T) => void
  /** id of the visible label; the button is a combobox named by it */
  labelledBy: string
  className?: string
}

function DropdownItem<T extends string>({
  option,
  selected
}: {
  option: DropdownOption<T>
  selected: boolean
}): React.JSX.Element {
  const labelId = useId()
  const noteId = useId()
  return (
    <Select.Item
      value={option.value}
      aria-labelledby={labelId}
      aria-describedby={option.note ? noteId : undefined}
      className={cn(
        'flex cursor-default items-baseline justify-between gap-6 rounded-md px-2.5 py-1.5 text-[13px] outline-none',
        selected && 'bg-hover-fill font-medium',
        'data-highlighted:bg-foreground/10'
      )}
    >
      <Select.ItemText>
        <span id={labelId} className="whitespace-nowrap">
          {option.label}
        </span>
      </Select.ItemText>
      {option.note && (
        <span
          id={noteId}
          title={option.note}
          className="min-w-0 fade-cut text-xs font-normal text-muted-foreground"
        >
          {option.note}
        </span>
      )}
    </Select.Item>
  )
}

/**
 * Choose one of a few options, quietly: no border at rest, a one-line option with an optional note. Base UI's Select underneath, so the keys are its own
 * (arrows, Enter, Esc, Tab closes). The chosen option is marked by its background, not a checkmark.
 */
export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  labelledBy,
  className
}: DropdownProps<T>): React.JSX.Element {
  return (
    <Select.Root
      value={value}
      items={options.map(({ value: itemValue, label }) => ({ value: itemValue, label }))}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next)
        if (option) onChange(option.value)
      }}
    >
      <Select.Trigger
        aria-labelledby={labelledBy}
        className={cn(
          'group -mr-2 flex h-8 min-w-0 items-center justify-between gap-1.5 rounded-sm pr-2 pl-2.5 text-[13px] hover:bg-hover-fill focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden data-popup-open:bg-hover-fill data-popup-open:focus-visible:bg-focus-fill',
          className
        )}
      >
        <Select.Value className="fade-cut" title={options.find((option) => option.value === value)?.label} />
        <Select.Icon>
          <ChevronDown
            aria-hidden
            className="size-3.5 text-muted-foreground transition-transform group-data-popup-open:rotate-180"
          />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          sideOffset={4}
          align="end"
          alignItemWithTrigger={false}
          className="isolate z-50 outline-none"
        >
          <Select.Popup
            // Escape closes the list only; the Settings dialog behind it stays.
            onKeyDown={(event) => {
              if (event.key === 'Escape') event.stopPropagation()
            }}
            className="max-h-(--available-height) w-max max-w-[340px] min-w-[150px] origin-(--transform-origin) overflow-y-auto rounded-[10px] border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            {options.map((option) => (
              <DropdownItem key={option.value} option={option} selected={option.value === value} />
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}
