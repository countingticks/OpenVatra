import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { ChatOptions } from '@app/core/generated'
import { useModels } from '@app/features/models'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@app/ui/dropdown-menu'
import { Label } from '@app/ui/label'
import { Switch } from '@app/ui/switch'
import { answerSampling, effortLabels, effortLevels, shownEffort } from './chatOptions'
import { useChatOptions } from './useChatOptions'

const presets = [
  { value: 'default', label: 'Model defaults' },
  { value: 'precise', label: 'Precise' },
  { value: 'creative', label: 'Creative' },
  { value: 'custom', label: 'Custom' }
] as const

// Focus fills the row, so the switch needs no ring; off, its usual track would vanish into that fill. The dark:
// copy is needed because the switch's own dark:data-unchecked: is more specific than a plain focus-visible:.
// Written out in full: Tailwind finds classes by scanning for whole strings.
const switchFocus =
  'focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-hidden focus-visible:data-unchecked:bg-[color-mix(in_oklch,var(--border-strong),var(--foreground)_20%)] dark:focus-visible:data-unchecked:bg-[color-mix(in_oklch,var(--border-strong),var(--foreground)_20%)]'
const round2 = (value: number): number => Math.round(value * 100) / 100
const row = 'flex h-7 w-full items-center justify-between gap-3 rounded-sm px-2.5 text-[13px]'
// Geist's glyphs sit high in their line box: trimming to cap height and baseline centres them optically.
const trim = '[text-box:trim-both_cap_alphabetic]'

/** One row that opens a submenu of radio choices: "Effort  Medium ›". */
function ChoiceRow<T extends string>({
  label,
  value,
  choices,
  onChange,
  onItemClick,
  closeOnClick = []
}: {
  label: string
  value: T
  choices: readonly { value: T; label: string; note?: string }[]
  onChange(value: T): void
  /** Called for every click on an item, also on the checked one (onChange is not). */
  onItemClick?(value: T): void
  /** The items that close the menu when clicked; the others keep it open. */
  closeOnClick?: readonly T[]
}): React.JSX.Element {
  const shown = choices.find((choice) => choice.value === value)?.label ?? ''
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label}: ${shown}`}
        className={`${row} hover:bg-accent focus-visible:bg-focus-fill focus-visible:outline-hidden data-popup-open:bg-accent focus-visible:data-popup-open:bg-focus-fill`}
      >
        <span className={trim}>{label}</span>
        <span className="flex items-center gap-1 text-muted-foreground">
          <span className={trim}>{shown}</span>
          <ChevronRight aria-hidden className="size-3.5" />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="w-52">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const choice = choices.find((candidate) => candidate.value === next)
            if (choice) onChange(choice.value)
          }}
        >
          {choices.map((choice) => (
            <DropdownMenuRadioItem
              key={choice.value}
              value={choice.value}
              closeOnClick={closeOnClick.includes(choice.value)}
              onClick={onItemClick && (() => onItemClick(choice.value))}
            >
              <span className="text-[13px]">{choice.label}</span>
              {choice.note !== undefined && (
                <span className="ml-auto text-[13px] text-muted-foreground">{choice.note}</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** How this chat answers (thinking, effort, style): the rows under the model list in the model button's menu. */
export function AnswerOptions({
  chatId,
  model,
  onCustom
}: {
  chatId: string | undefined
  model: string | null
  /** Custom was clicked: the caller closes the menu and opens the dialog. */
  onCustom(): void
}): React.JSX.Element {
  const thinkingId = useId()
  const { options, set } = useChatOptions(chatId)
  const [failed, setFailed] = useState(false)
  const entry = useModels().find((candidate) => candidate.id === model)
  const thinking = entry?.thinking ?? {
    mode: 'none',
    efforts: []
  }
  // The levels this model takes; the row shows the one it answers with, which may differ from the chat's choice.
  const efforts = effortLevels
    .filter((level) => thinking.efforts.includes(level))
    .map((level) => ({ value: level, label: effortLabels[level] }))
  const effort = shownEffort(thinking, options)
  // Derived on render, so it follows the Thinking switch at once.
  const temperature = answerSampling(entry, options).temperature
  const styles = presets.map((preset) =>
    preset.value === 'default' && typeof temperature === 'number'
      ? { ...preset, note: `temp ${round2(temperature)}` }
      : preset
  )

  function change(next: ChatOptions): void {
    set(next).then(
      () => setFailed(false),
      () => setFailed(true)
    )
  }

  return (
    <>
      {thinking.mode === 'toggle' && (
        <div className={`${row} has-[:focus-visible]:bg-focus-fill`}>
          <Label htmlFor={thinkingId} className={`block text-[13px] font-normal ${trim}`}>
            Thinking
          </Label>
          <Switch
            id={thinkingId}
            checked={options.thinking}
            className={switchFocus}
            onCheckedChange={(checked) => change({ ...options, thinking: checked })}
          />
        </div>
      )}
      {thinking.mode === 'always' && (
        <div className={row}>
          <span className={trim}>Thinking</span>
          <span className={`text-muted-foreground ${trim}`}>Always</span>
        </div>
      )}
      {effort !== null && (
        <ChoiceRow
          label="Effort"
          value={effort}
          choices={efforts}
          onChange={(next) => change({ ...options, effort: next })}
        />
      )}
      <ChoiceRow
        label="Style"
        value={options.preset}
        choices={styles}
        onChange={(preset) => {
          if (preset !== 'custom') change({ ...options, preset })
        }}
        closeOnClick={['custom']}
        onItemClick={(preset) => {
          if (preset === 'custom') onCustom()
        }}
      />
      {failed && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {"Couldn't save. Try again."}
        </p>
      )}
    </>
  )
}
