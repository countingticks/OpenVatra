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
  /** The file is searched for each question instead of sent whole. */
  searched?: boolean
  error?: string
  warning?: ChipWarning
  onRemove?(): void
  onOpen?(): void
}

/** An AttachmentChip that shows an image attachment's thumbnail, and how a file is read. */
export function FileChip({ attachment, image, searched, ...chip }: FileChipProps): React.JSX.Element {
  const isImage = attachment?.kind === 'image'
  const thumbnail = useAttachmentImageQuery(
    { id: attachment?.id ?? '', thumb: true },
    { skip: !isImage }
  ).data
  const share = useAppSelector((state) => selectIndexing(state, attachment?.id))
  let note: string | undefined
  if (!isImage && !image) {
    if (share !== undefined) note = `Indexing ${Math.floor(share * 100 + 1e-9)}%`
    else if (searched) note = 'Searched, not sent whole'
  }
  return (
    <AttachmentChip
      {...chip}
      note={note}
      image={isImage || image}
      thumbnail={isImage ? thumbnail : undefined}
    />
  )
}
