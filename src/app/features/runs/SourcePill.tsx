import { useState } from 'react'
import { cn } from '@app/lib/utils'

/**
 * The small button after a linked sentence. Its name is generated content, so nothing that reads the answer's text
 * (selection, quotes, find) holds it.
 */
export function SourcePill({
  name,
  description,
  on,
  className,
  onMouseEnter,
  ...props
}: {
  /** The short name. */
  name: string
  /** "Closest passage: …" */
  description: string
  /** Pointed at, focused by keyboard, or its pop-up is open. */
  on: boolean
} & Omit<React.ComponentProps<'button'>, 'name' | 'title' | 'type'>): React.JSX.Element {
  // A tooltip on every pill would cover the pop-up, which has the full name anyway.
  const [cut, setCut] = useState(false)
  return (
    // aria-description is global in ARIA 1.3; the rule knows 1.2.
    // eslint-disable-next-line jsx-a11y/role-supports-aria-props
    <button
      {...props}
      type="button"
      aria-label={name}
      aria-description={description}
      title={cut ? name : undefined}
      onMouseEnter={(event) => {
        const label = event.currentTarget.firstElementChild
        setCut(label !== null && label.scrollWidth > label.clientWidth)
        onMouseEnter?.(event)
      }}
      // Not inline-flex: that puts a line break in copied text at every pill.
      className={cn(
        'relative -top-px mr-[4px] ml-[5px] inline-block h-5 cursor-pointer rounded-full border border-transparent bg-muted px-[7px] align-middle text-xs leading-[18px] font-normal text-muted-foreground not-italic outline-hidden transition-[background-color,color] duration-120',
        'focus-visible:border-muted-foreground focus-visible:bg-focus-fill focus-visible:text-foreground',
        on && 'bg-linked-on text-foreground',
        className
      )}
    >
      <span
        data-name={name}
        className="inline-block max-w-[130px] align-top fade-cut before:content-[attr(data-name)]"
      />
    </button>
  )
}
