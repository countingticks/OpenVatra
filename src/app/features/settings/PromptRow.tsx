import { useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { DeletePrompt } from './DeletePrompt'
import { useDeletePrompt } from './useDeletePrompt'
import { Button } from '@app/ui/button'
import { Fold } from '@app/ui/Fold'
import type { PromptItem } from '@app/core/generated'

// As high as a SettingRow. The divider is the row's own, since SettingGroup only reaches the list.
const item = 'flex min-h-[52px] flex-col border-b border-border last:border-b-0'

/** A saved prompt, its description under its name; a click opens its editor. */
export function PromptRow({
  prompt,
  unsaved,
  onOpen,
  onDeleted
}: {
  prompt: PromptItem
  /** A draft of it is kept. */
  unsaved: boolean
  onOpen: () => void
  onDeleted: () => void
}): React.JSX.Element {
  const { name, description, problem } = prompt

  if (problem) return <ProblemRow prompt={prompt} unsaved={unsaved} onDeleted={onDeleted} />

  return (
    <li className={item}>
      <button
        type="button"
        data-prompt={name}
        onClick={onOpen}
        className="-mx-2.5 flex w-[calc(100%+20px)] flex-1 items-center gap-3 rounded-md px-2.5 py-2 text-left hover:bg-hover-fill focus-visible:bg-focus-fill focus-visible:outline-hidden"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span title={name} className="fade-cut text-sm font-medium">
            {name}
          </span>
          {description && (
            <span title={description} className="fade-cut text-[12.5px] text-muted-foreground">
              {description}
            </span>
          )}
        </span>
        {unsaved && <span className="shrink-0 text-xs text-muted-foreground">Not saved yet</span>}
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}

/** A file that can't be used: why, and the way to get rid of it. */
function ProblemRow({
  prompt,
  unsaved,
  onDeleted
}: {
  prompt: PromptItem
  unsaved: boolean
  onDeleted: () => void
}): React.JSX.Element {
  const { name, problem, persona } = prompt
  const deletion = useDeletePrompt(name)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const reason = problem?.line ? `Line ${problem.line}: ${problem.message}` : problem?.message

  return (
    <li className={item}>
      <div className="flex flex-1 items-center gap-3 py-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="fade-cut font-mono text-sm" title={name}>
            {name}
          </span>
          <span className="fade-cut text-[12.5px] text-destructive select-text" title={reason}>
            {reason}
          </span>
        </div>
        {unsaved && <span className="shrink-0 text-xs text-muted-foreground">Not saved yet</span>}
        <Button
          ref={deleteButton}
          variant="ghost"
          size="sm"
          className="shrink-0 text-destructive"
          data-prompt={name}
          onClick={deletion.ask}
        >
          Delete…
        </Button>
      </div>
      <Fold open={deletion.asking}>
        {deletion.asking ? (
          <div className="pb-2.5">
            <DeletePrompt
              name={name}
              persona={persona}
              deleting={deletion.deleting}
              onDelete={() => void deletion.remove().then((gone) => gone && onDeleted())}
              onKeep={() => {
                deletion.keep()
                deleteButton.current?.focus()
              }}
            />
          </div>
        ) : null}
      </Fold>
      {deletion.problem && (
        <p role="alert" className="pb-2.5 text-xs text-destructive select-text">
          {deletion.problem}
        </p>
      )}
    </li>
  )
}
