import { useAttachmentImageQuery } from '@app/core/attachments'
import type { Attachment } from '@app/core/generated'
import { useAppSelector } from '@app/store/hooks'
import { AttachmentChip, type ChipWarning } from '@app/ui/AttachmentChip'
import { selectIndexing } from './liveSlice'

interface FileChipProps {
  name: string
  status: 'uploading' | 'done' | 'error'
  /** Done chips: an image's thumbnail is fetched from core. */
  attachment?: Attachment
  /** An image that has no attachment yet (still uploading) shows the image icon. */
  image?: boolean
  error?: string
  warning?: ChipWarning
  onRemove?(): void
  onOpen?(chip: HTMLElement): void
}

/** An AttachmentChip that shows an image attachment's thumbnail, and how far a file's indexing is. */
export function FileChip({ attachment, image, ...chip }: FileChipProps): React.JSX.Element {
  const isImage = attachment?.kind === 'image'
  const thumbnail = useAttachmentImageQuery(
    { id: attachment?.id ?? '', thumb: true },
    { skip: !isImage }
  ).data
  const share = useAppSelector((state) => selectIndexing(state, attachment?.id))
  const note =
    share !== undefined && !isImage && !image ? `Indexing ${Math.floor(share * 100 + 1e-9)}%` : undefined
  return (
    <AttachmentChip
      {...chip}
      note={note}
      image={isImage || image}
      thumbnail={isImage ? thumbnail : undefined}
    />
  )
}
