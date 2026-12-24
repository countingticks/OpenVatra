import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@app/ui/dropdown-menu'

/** A row that opens a list of choices to the left and shows the chosen one. */
export function PageChoice<T extends string>({
  label,
  value,
  choices,
  onChange
}: {
  label: string
  value: T
  choices: readonly { value: T; label: string; detail?: string }[]
  onChange(value: T): void
}): React.JSX.Element {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="h-7">
        <span className="shrink-0">{label}</span>
        <span className="min-w-0 flex-1 truncate pl-2 text-right text-muted-foreground">
          {choices.find((choice) => choice.value === value)?.label}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent side="left" className="w-[190px]">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice.value} value={choice.value} closeOnClick className="h-7">
              <span>{choice.label}</span>
              {choice.detail && <span className="ml-auto text-muted-foreground">{choice.detail}</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
