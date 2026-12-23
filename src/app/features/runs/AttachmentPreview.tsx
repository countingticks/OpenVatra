import type { Attachment } from '@app/core/generated'
import { useAttachmentImageQuery } from '@app/core/attachments'
import { formatFileSize } from '@app/lib/formatFileSize'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@app/ui/dialog'

function ImageBody({ id, name }: { id: string; name: string }): React.JSX.Element {
  const { data, isError, isLoading } = useAttachmentImageQuery({ id, thumb: false })
  if (isLoading) return <p className="text-muted-foreground">Loading…</p>
  if (isError || data === undefined)
    return <p className="text-destructive select-text">Couldn&apos;t load this image.</p>
  return <img src={data} alt={name} className="mx-auto block max-h-[70vh] max-w-full object-contain" />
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
      <DialogContent className="gap-3 sm:max-w-[640px]">
        {image && (
          <>
            {/* Name and size on one line; a long name is cut, the whole name is its tooltip. */}
            <div className="flex min-w-0 items-baseline gap-2 pr-8">
              <DialogTitle title={image.name} className="min-w-0 truncate leading-normal">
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
