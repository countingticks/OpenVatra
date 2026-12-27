import { useRef } from 'react'
import type { UsedPrompt } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { markClass } from '@app/ui/MarkedField'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@app/ui/popover'

/** A click of the mouse that left text selected: the reader was selecting, not opening. A key's click has no count. */
const selecting = (event: Event): boolean =>
  event instanceof MouseEvent && event.detail > 0 && document.getSelection()?.isCollapsed === false

/** A prompt's name in a sent message; it opens the text the prompt had when the message was sent. */
export function PromptName({ typed, prompt }: { typed: string; prompt: UsedPrompt }): React.JSX.Element {
  const text = useRef<HTMLDivElement>(null)
  const name = `/${prompt.name}`
  return (
    <Popover
      onOpenChange={(open, details) => {
        if (open && selecting(details.event)) details.cancel()
      }}
    >
      <PopoverTrigger
        nativeButton={false}
        render={<span />}
        aria-label={`${name}, show the prompt's text`}
        className={cn(
          markClass,
          'cursor-pointer outline-hidden transition-colors duration-120',
          'hover:bg-mention-on hover:shadow-[0_0_0_1px_var(--mention-on)]',
          'focus-visible:bg-mention-on focus-visible:shadow-[0_0_0_1px_var(--mention-on)]',
          'data-popup-open:bg-mention-on data-popup-open:shadow-[0_0_0_1px_var(--mention-on)]'
        )}
      >
        {typed}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
        initialFocus={text}
        className="max-h-[min(360px,var(--available-height))] w-[420px] max-w-[calc(100vw-24px)] gap-0 p-0"
      >
        <PopoverTitle title={name} className="shrink-0 px-3 pt-2.5 pb-1.5 text-[13px] font-medium fade-cut">
          {name}
        </PopoverTitle>
        {/* It takes the focus so that the keys scroll it. */}
        <div
          ref={text}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- what scrolls can take the focus
          tabIndex={0}
          className="min-h-0 overflow-y-auto px-3 pb-3 text-[13px] leading-[1.6] wrap-anywhere whitespace-pre-wrap outline-none select-text"
        >
          {prompt.text}
        </div>
      </PopoverContent>
    </Popover>
  )
}
