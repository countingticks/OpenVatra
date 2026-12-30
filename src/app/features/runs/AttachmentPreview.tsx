import type { Attachment } from '@app/core/generated'
import { useAttachmentImageQuery } from '@app/core/attachments'
import { formatFileSize } from '@app/lib/formatFileSize'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@app/ui/dialog'

function ImageBody({ id, name }: { id: string; name: string }): React.JSX.Element {
  const { data, isError, isLoading } = useAttachmentImageQuery({ id, thumb: false })
  if (isLoading) return <p className="text-muted-foreground">Loading…</p>
  if (isError || data === undefined)
    return <p className="text-destructive select-text">Couldn&apos;t load this image.</p>
  // Its own size, only made smaller: the 100px are the dialog's margin, padding, name row and gap.
  return <img src={data} alt={name} className="mx-auto block max-h-[calc(100vh-100px)] max-w-full" />
}

/** An attached picture, whole; open while `image` is set. Other files open in the side panel. */
export function AttachmentPreview({
  image,
  onClose
}: {
  image: Attachment | null
  onClose(): void
}): React.JSX.Element {
  return (
    <Dialog open={image !== null} onOpenChange={(open) => !open && onClose()}>
      {/* As wide as its picture: `w-max`, as a fixed box from the middle would else only get half the window. */}
      <DialogContent className="w-max max-w-[calc(100%-2rem)] min-w-80 grid-cols-[minmax(0,1fr)] gap-3 sm:max-w-[calc(100%-2rem)]">
        {image && (
          <>
            {/* Name and size on one line; a long name is cut, the whole name is its tooltip. */}
            {/* `w-0 min-w-full`: the row takes the picture's width and never adds to it. */}
            <div className="flex w-0 min-w-full items-baseline gap-2 pr-8">
              <DialogTitle title={image.name} className="min-w-0 fade-cut leading-normal">
                {image.name}
              </DialogTitle>
              <DialogDescription className="shrink-0">{formatFileSize(image.size)}</DialogDescription>
            </div>
            <ImageBody id={image.id} name={image.name} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
