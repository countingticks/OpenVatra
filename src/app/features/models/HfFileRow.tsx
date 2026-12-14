import { DownloadNotes } from './DownloadNotes'
import { DownloadSlot } from './DownloadSlot'
import { useRowDownload } from './useRowDownload'
import { formatSize } from './modelText'
import type { Group } from '@app/core/generated'
import type { DownloadItem } from '@app/core/types'

interface HfFileRowProps {
  /** owner/name */
  repo: string
  group: Group
  diskFreeBytes: number | null
  /** The group's place in the download queue, if it has one. */
  item: DownloadItem | undefined
  /** The too big question is open on this row. */
  asking: boolean
  onAsking: (open: boolean) => void
}

/** Room a download leaves free on the disk, as core's catalog does. */
const spare = 2 * 1024 ** 3

/** One quant of a repo: its name, size and the one thing you can do with it right now, with the notes below. */
export function HfFileRow({
  repo,
  group,
  diskFreeBytes,
  item,
  asking,
  onAsking
}: HfFileRowProps): React.JSX.Element {
  const needed = group.sizeBytes + spare
  const download = useRowDownload({
    name: `${repo} ${group.quant}`,
    start: { hf: { repo, quant: group.quant } },
    item,
    installed: group.installed,
    tooBig: group.fit === 'tooBig',
    shortBytes: diskFreeBytes !== null && needed > diskFreeBytes ? needed - diskFreeBytes : 0,
    asking,
    onAsking
  })

  return (
    <li className="flex flex-col">
      <div className="flex min-h-[38px] items-center gap-2.5 text-[12.5px]">
        <span className="min-w-[84px] shrink-0 font-mono">{group.quant}</span>
        <span className="shrink-0 text-muted-foreground">{formatSize(group.sizeBytes)}</span>
        <span aria-hidden className="min-w-0 flex-1" />
        <DownloadSlot download={download} />
      </div>
      <DownloadNotes download={download} />
    </li>
  )
}
