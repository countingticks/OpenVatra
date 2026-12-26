import { ChevronRight } from 'lucide-react'
import type { PromptItem } from '@app/core/generated'

/** A saved prompt on one line; a click opens its editor. */
export function PromptRow({
  prompt,
  unsaved,
  onOpen
}: {
  prompt: PromptItem
  /** A draft of it is kept. */
  unsaved: boolean
  onOpen: () => void
}): React.JSX.Element {
  const { name, description, problem } = prompt

  if (problem) {
    const reason = problem.line ? `Line ${problem.line}: ${problem.message}` : problem.message
    return (
      <li className="flex h-11 items-center gap-2.5">
        <span className="max-w-[45%] shrink-0 truncate font-mono text-[13px]" title={name}>
          {name}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-destructive select-text" title={reason}>
          {reason}
        </span>
        {unsaved && <span className="shrink-0 text-xs text-muted-foreground">Not saved yet</span>}
      </li>
    )
  }

  return (
    <li className="flex flex-col">
      <button
        type="button"
        data-prompt={name}
        onClick={onOpen}
        className="-mx-2.5 flex h-11 w-[calc(100%+20px)] items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-hover-fill focus-visible:bg-focus-fill focus-visible:outline-hidden"
      >
        <span className="max-w-[45%] shrink-0 truncate text-[13.5px] font-medium">{name}</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{description}</span>
        {unsaved && <span className="shrink-0 text-xs text-muted-foreground">Not saved yet</span>}
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}
