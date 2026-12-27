import { FileText, Image, LoaderCircle, X } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { Hint } from '@app/ui/Hint'

export interface ChipWarning {
  text: string
  action?: { label: string; onClick(): void }
}

interface AttachmentChipProps {
  name: string
  status: 'uploading' | 'done' | 'error'
  /** status 'error': shown under the name. */
  error?: string
  /** Shown under the name, unless there is an error. */
  warning?: ChipWarning
  /** Shown quietly after the name, on its line, unless there is an error or a warning. */
  note?: string
  /** A data: URL shown in place of the file icon. */
  thumbnail?: string
  /** Shows the image icon instead of the file icon (an image whose thumbnail isn't there yet). */
  image?: boolean
  onRemove?(): void
  /** The name becomes a button, which it gets, so the focus can come back to it. */
  onOpen?(chip: HTMLElement): void
}

/** One attached file: icon and name (and why it failed), a spinner while it uploads. */
export function AttachmentChip({
  name,
  status,
  error,
  warning,
  note,
  thumbnail,
  image,
  onRemove,
  onOpen
}: AttachmentChipProps): React.JSX.Element {
  const failed = status === 'error'
  const nameClass = 'block text-left text-sm font-medium leading-4'
  return (
    <div
      className={cn(
        'flex min-h-[34px] max-w-[240px] items-center gap-2 rounded-lg border bg-background py-1.5 pr-1.5 pl-2',
        failed && 'border-destructive'
      )}
    >
      {thumbnail && <img src={thumbnail} alt="" className="size-8 shrink-0 rounded-md object-cover" />}
      {status === 'uploading' ? (
        <LoaderCircle
          role="status"
          aria-label={`Uploading ${name}`}
          className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
        />
      ) : (
        !thumbnail &&
        (image ? (
          <Image aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ))
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {onOpen ? (
          <button
            type="button"
            title={name}
            aria-label={`Preview ${name}`}
            onClick={(event) => onOpen(event.currentTarget)}
            className={cn(
              nameClass,
              'rounded-sm hover:underline focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden'
            )}
          >
            <span className="block fade-cut">{name}</span>
          </button>
        ) : (
          <span title={name} className={cn(nameClass, 'fade-cut')}>
            {name}
          </span>
        )}
        {failed && <span className="text-xs leading-4 text-destructive select-text">{error}</span>}
        {!failed && warning && (
          <span className="flex flex-col items-start gap-0.5 text-xs leading-4">
            <span className="text-warning">{warning.text}</span>
            {warning.action && (
              <button
                type="button"
                onClick={warning.action.onClick}
                className="rounded-sm text-left underline hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden"
              >
                {warning.action.label}
              </button>
            )}
          </span>
        )}
      </div>
      {!failed && !warning && note && (
        <span className="shrink-0 text-xs leading-4 text-muted-foreground tabular-nums">{note}</span>
      )}
      {onRemove && (
        <Hint label="Remove">
          <button
            type="button"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
            className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </Hint>
      )}
    </div>
  )
}
