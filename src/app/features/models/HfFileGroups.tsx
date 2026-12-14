import { useEffect, useState } from 'react'
import { HfFileRow } from './HfFileRow'
import { useSetup } from './useSetup'
import { useListHfFilesQuery } from '@app/core/generated'
import { failureReason } from './modelText'

interface HfFileGroupsProps {
  owner: string
  name: string
  /** Tells the repo's row the tags of the listing (it adds Vision when a quant has a projector). */
  onTags: (tags: string[]) => void
}

/** The quants of one repo with their size and download slot. Mounted only while the repo is open. */
export function HfFileGroups({ owner, name, onTags }: HfFileGroupsProps): React.JSX.Element {
  const { data: listing, error, isLoading } = useListHfFilesQuery({ owner, name })
  const { downloads } = useSetup()
  // One too big question at a time.
  const [askingId, setAskingId] = useState<string | null>(null)

  useEffect(() => {
    if (listing) onTags(listing.tags)
  }, [listing, onTags])

  if (isLoading)
    return (
      <p role="status" className="pb-2 pl-3 text-[12.5px] text-muted-foreground">
        Loading files…
      </p>
    )
  if (!listing) {
    return (
      <p role="alert" className="pb-2 pl-3 text-[12.5px] text-destructive">
        {failureReason(error)}
      </p>
    )
  }
  if (listing.groups.length === 0) {
    return <p className="pb-2 pl-3 text-[12.5px] text-muted-foreground">No GGUF files here.</p>
  }

  return (
    <ul className="flex flex-col pb-2 pl-3">
      {listing.groups.map((group) => {
        const id = `hf:${listing.repo}:${group.quant}`
        return (
          <HfFileRow
            key={group.quant}
            repo={listing.repo}
            group={group}
            diskFreeBytes={listing.diskFreeBytes}
            item={downloads.find((download) => download.id === id)}
            asking={askingId === id}
            onAsking={(open) => setAskingId(open ? id : null)}
          />
        )
      })}
    </ul>
  )
}
