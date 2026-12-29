import { useState } from 'react'
import { Pager } from './Pager'
import { SuggestedRow } from './SuggestedRow'
import { useListPages } from './useListPages'
import { formatSize, wholeGigabytes } from './modelText'
import { offeredModels, type ModelWord } from './offeredModels'
import { SettingGroup } from '@app/ui/SettingGroup'
import type { DownloadItem } from '@app/core/types'
import type { CatalogView } from './catalogView'

const rowHeight = 44

/** "412 GB free" from 10 GB up, "9.4 GB free" below. */
function freeText(bytes: number): string {
  return bytes >= 10 * 1024 ** 3 ? `${wholeGigabytes(bytes)} GB free` : `${formatSize(bytes)} free`
}

/** The group "Suggested for this PC": as many models a page as the dialog has room for. */
export function SuggestedList({
  catalog,
  downloads
}: {
  catalog: CatalogView
  downloads: DownloadItem[]
}): React.JSX.Element {
  const { entries, diskFreeBytes } = catalog
  const { listRef, perPage, page, first, turn } = useListPages({ total: entries.length, rowHeight })
  // One too big question at a time; turning the page closes it.
  const [askingId, setAskingId] = useState<string | null>(null)
  const rows = entries.slice(first, first + perPage)
  const pages = Math.max(1, Math.ceil(entries.length / perPage))
  // The words are picked from the whole catalog, so a row on another page can still hold one.
  const words = new Map<string, ModelWord>()
  for (const offered of offeredModels(catalog)) {
    if (offered.word) words.set(offered.entry.id, offered.word)
  }

  return (
    <SettingGroup
      title="Suggested for this PC"
      action={
        diskFreeBytes !== null && (
          <span className="text-[12.5px] text-muted-foreground">{freeText(diskFreeBytes)}</span>
        )
      }
    >
      <ul
        ref={listRef}
        aria-label="Suggested models"
        // A new element for each page, so useListPages measures its room again at each turn, which a list whose top
        // has moved needs. With more than one page the list keeps a full page of height, so the arrows stay put.
        key={page}
        style={pages > 1 ? { minHeight: perPage * rowHeight } : undefined}
        className="flex flex-col"
      >
        {rows.map((entry) => (
          <SuggestedRow
            key={entry.id}
            entry={entry}
            word={words.get(entry.id) ?? null}
            item={downloads.find((download) => download.id === entry.id)}
            asking={askingId === entry.id}
            onAsking={(open) => setAskingId(open ? entry.id : null)}
          />
        ))}
      </ul>
      <Pager
        page={page}
        pages={pages}
        text={`${first + 1}–${first + rows.length} of ${entries.length}`}
        onPage={(to) => {
          setAskingId(null)
          turn(to)
        }}
      />
    </SettingGroup>
  )
}
