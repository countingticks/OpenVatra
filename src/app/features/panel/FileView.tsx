import { memo } from 'react'
import { useAttachmentTextQuery } from '@app/core/attachments'
import { FileText } from './FileText'
import type { PanelFile, PanelTab } from './panelSlice'
import type { PageSpot } from './pdfLayout'
import { PdfView } from './PdfView'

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

export const FileView = memo(function FileView(props: Props): React.JSX.Element {
  const { file } = props
  if (!file.pdf) return <AttachedText {...props} />
  return <PdfView {...props} stored={file.opened ? null : <AttachedText {...props} />} />
})
