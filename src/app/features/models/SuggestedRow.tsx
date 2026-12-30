import { DownloadNotes } from './DownloadNotes'
import { DownloadSlot } from './DownloadSlot'
import { useRowDownload } from './useRowDownload'
import { formatSize } from './modelText'
import type { DownloadItem } from '@app/core/types'
import type { CatalogEntry } from './catalogView'
import type { ModelWord } from './offeredModels'

interface SuggestedRowProps {
  entry: CatalogEntry
  /** Smartest, Balanced or Fastest, as the welcome page names it; null when the model has no word. */
  word: ModelWord | null
  /** This entry's place in the download queue, if it has one. */
  item: DownloadItem | undefined
  /** The too big question is open on this row. */
  asking: boolean
  onAsking: (open: boolean) => void
}

const capitalised = (tag: string): string => tag.charAt(0).toUpperCase() + tag.slice(1)

/** One suggested model on one 44px line: name, its tags, size, and the one thing you can do with it right now. */
export function SuggestedRow({ entry, word, item, asking, onAsking }: SuggestedRowProps): React.JSX.Element {
  const download = useRowDownload({
    name: entry.name,
    start: { catalogId: entry.id },
    item,
    installed: entry.installed,
    tooBig: entry.fit === 'tooBig',
    shortBytes: entry.diskShortBytes,
    asking,
    onAsking
  })
  const tags = [...entry.tags.filter((tag) => tag !== 'chat').map(capitalised), ...(word ? [word] : [])].join(
    ' · '
  )

  return (
    <li className="flex flex-col">
      <div className="flex h-11 items-center gap-2.5 text-[13.5px]">
        <span className="min-w-0 fade-cut" title={entry.name}>
          {entry.name}
        </span>
        {tags && <span className="shrink-0 text-xs text-muted-foreground max-[640px]:hidden">{tags}</span>}
        <span aria-hidden className="min-w-0 flex-1" />
        <span className="min-w-[52px] shrink-0 text-right text-[12.5px] tabular-nums text-muted-foreground">
          {formatSize(entry.sizeBytes)}
        </span>
        <span className="flex min-w-[84px] shrink-0 justify-end">
          <DownloadSlot download={download} />
        </span>
      </div>
      <DownloadNotes download={download} />
    </li>
  )
}
