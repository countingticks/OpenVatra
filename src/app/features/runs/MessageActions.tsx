import { cn } from '@app/lib/utils'

/**
 * A message's icon row. It fades in while the pointer is on the message (`group/message`) or the keyboard's focus is in
 * the row, and keeps its place meanwhile, so nothing shifts.
 */
export function MessageActions({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex items-center gap-0.5 text-muted-foreground opacity-0 transition-opacity duration-200 ease-(--panel-ease) group-hover/message:opacity-100 has-focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
        className
      )}
    >
      {children}
    </div>
  )
}
