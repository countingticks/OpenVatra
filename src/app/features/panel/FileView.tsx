import { memo, useMemo } from 'react'
import { useAttachmentTextQuery } from '@app/core/attachments'
import { FileText } from './FileText'
import type { PanelFile, PanelTab } from './panelSlice'
import type { PageSpot } from './pdfLayout'
import { PdfView } from './PdfView'
import { useSourceBytes } from './useSourceBytes'

/** Where a tab was left, and what it had been asked for by then. */
export interface KeptScroll {
  asked: number
  top: number
  /** In a PDF: the place on a page, as the heights above it may change. */
  spot?: PageSpot
}

interface Props {
  tab: PanelTab
  file: PanelFile
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
  /** The panel is on its way in or out. */
  sliding: boolean
}

/** An attached file, from the text the model read (decision 207). */
function AttachedText({ file, ...rest }: Props): React.JSX.Element {
  const { data, isError } = useAttachmentTextQuery({ id: file.id })
  return <FileText {...rest} name={file.name} text={isError ? null : data} />
}

/** A file opened from the disk, as it is there now. */
function OpenedText({ file, ...rest }: Props): React.JSX.Element {
  const bytes = useSourceBytes(file.id, rest.tab.reloads)
  const text = useMemo(() => {
    if (bytes.status === 'loading') return undefined
    return bytes.status === 'ok' ? new TextDecoder().decode(bytes.data) : null
  }, [bytes])
  return <FileText {...rest} name={file.name} text={text} />
}

export const FileView = memo(function FileView(props: Props): React.JSX.Element {
  const { file } = props
  if (!file.pdf) return file.opened ? <OpenedText {...props} /> : <AttachedText {...props} />
  return <PdfView {...props} stored={file.opened ? null : <AttachedText {...props} />} />
})
