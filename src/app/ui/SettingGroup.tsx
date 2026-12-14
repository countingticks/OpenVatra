import { useId } from 'react'

/** A heading and its rows. The last row has no divider. */
export function SettingGroup({
  title,
  action,
  children
}: {
  title?: string
  /** On the right of the heading; needs a title. */
  action?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const headingId = useId()
  return (
    <section aria-labelledby={title ? headingId : undefined} className="mt-7 first:mt-0.5">
      {title && (
        <div className="mb-1 flex min-h-7 items-center justify-between">
          <h3 id={headingId} className="text-[13px] font-medium text-muted-foreground">
            {title}
          </h3>
          {action}
        </div>
      )}
      <div className="*:last:border-b-0">{children}</div>
    </section>
  )
}
