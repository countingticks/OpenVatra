import { useLayoutEffect, useRef } from 'react'
import type { Attachment } from '@app/core/generated'
import { useAttachmentImageQuery, useAttachmentTextQuery } from '@app/core/attachments'
import { formatFileSize } from '@app/lib/formatFileSize'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@app/ui/dialog'

/** A passage of a file's text, in UTF-16 units. */
interface Place {
  at: number
  len: number
}

function TextBody({ id, place }: { id: string; place?: Place }): React.JSX.Element {
  const { data, isError, isLoading } = useAttachmentTextQuery({ id })
  const box = useRef<HTMLPreElement>(null)
  const passage = useRef<HTMLElement>(null)
  const from = place?.at ?? 0
  const to = from + (place?.len ?? 0)
  const marked = data !== undefined && from >= 0 && from < to && to <= data.length

  useLayoutEffect(() => {
    // Set, not animated: the reader asked for this place. offsetTop, because the dialog is still growing.
    if (marked && box.current && passage.current) {
      box.current.scrollTop = passage.current.offsetTop - box.current.clientHeight / 3
    }
  }, [marked, from])

  if (isLoading) return <p className="text-muted-foreground">Loading…</p>
  if (isError || data === undefined)
    return <p className="text-destructive select-text">Couldn&apos;t load this file.</p>
  return (
    <pre
      ref={box}
      // relative: the passage's place is measured from here.
      className="relative max-h-[60vh] overflow-auto rounded-lg bg-muted p-3 font-mono text-sm whitespace-pre-wrap"
    >
      {marked ? (
        <>
          {data.slice(0, from)}
          <mark ref={passage} className="bg-linked text-inherit">
            {data.slice(from, to)}
          </mark>
          {data.slice(to)}
        </>
      ) : (
        data
      )}
    </pre>
  )
}

function ImageBody({ id, name }: { id: string; name: string }): React.JSX.Element {
  const { data, isError, isLoading } = useAttachmentImageQuery({ id, thumb: false })
  if (isLoading) return <p className="text-muted-foreground">Loading…</p>
  if (isError || data === undefined)
    return <p className="text-destructive select-text">Couldn&apos;t load this image.</p>
  return <img src={data} alt={name} className="mx-auto block max-h-[70vh] max-w-full object-contain" />
}

function Body({ attachment, place }: { attachment: Attachment; place?: Place }): React.JSX.Element {
  return attachment.kind === 'image' ? (
    <ImageBody id={attachment.id} name={attachment.name} />
  ) : (
    <TextBody id={attachment.id} place={place} />
  )
}

/** The text the model read from an attached file, read-only; open while `attachment` is set. */
export function AttachmentPreview({
  attachment,
  place,
  returnTo,
  onClose
}: {
  attachment: Attachment | null
  /** A passage of the file's text, shown and scrolled to. */
  place?: Place
  /** Gets the focus when it closes, if it is still there. */
  returnTo?: HTMLElement | null
  onClose(): void
}): React.JSX.Element {
  return (
    <Dialog open={attachment !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="gap-3 sm:max-w-[640px]"
        finalFocus={() => (returnTo?.isConnected ? returnTo : true)}
      >
        {attachment && (
          <>
            {/* Name and size on one line; a long name is cut, the whole name is its tooltip. */}
            <div className="flex min-w-0 items-baseline gap-2 pr-8">
              <DialogTitle title={attachment.name} className="min-w-0 truncate leading-normal">
                {attachment.name}
              </DialogTitle>
              <DialogDescription className="shrink-0">{formatFileSize(attachment.size)}</DialogDescription>
            </div>
            <Body attachment={attachment} place={place} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
