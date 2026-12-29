import { useEffect, useRef, useState } from 'react'
import { HfRepoRow } from './HfRepoRow'
import { Pager } from './Pager'
import { failureReason } from './modelText'
import { joinBatches, searchRows, type Sort } from './searchRows'
import { useListPages } from './useListPages'
import { useSearchBatches } from './useSearchBatches'

interface HfResultsProps {
  query: string
  sort: Sort
}

const rowHeight = 52
const emptyText = 'py-6 text-center text-[13px] text-muted-foreground'

/**
 * What Hugging Face found for the settled query, as many repos a page as the dialog has room for. Core answers ten at a
 * time; the batches are joined here, so the pages run through to the last result without showing the seams. The parent
 * keys it by attempt, sort and query: a new one starts on page 1 with nothing open.
 */
export function HfResults({ query, sort }: HfResultsProps): React.JSX.Element {
  const { batches, loading, error, loadNext } = useSearchBatches(query, sort)
  // One repo is open at a time; turning the page closes it.
  const [openId, setOpenId] = useState<string | null>(null)
  const joined = joinBatches(batches)
  const more = batches.length > 0 && batches[batches.length - 1].hasMore
  const { listRef, perPage, page, first, turn } = useListPages({ total: joined.length, rowHeight, more })
  const { rows, short, hasNext } = searchRows(batches, first, perPage)
  // Next was pressed and the page it leads to needs a batch: the row that page starts with, once one has arrived. A row,
  // not a page number, so a resize while the batch is on its way still lands on the page that holds it.
  const turnTo = useRef<{ row: number; after: number } | null>(null)

  function go(to: number): void {
    setOpenId(null)
    turn(to)
  }

  useEffect(() => {
    const target = turnTo.current
    if (!target || batches.length <= target.after) return
    turnTo.current = null
    if (joined.length > target.row) {
      setOpenId(null)
      turn(Math.floor(target.row / perPage))
    }
  }, [batches.length, joined.length, perPage, turn])

  // A resize left the page short: fill it in place. After a failure only Next asks again.
  useEffect(() => {
    if (short && !loading && error === undefined) void loadNext()
  }, [short, loading, error, loadNext, batches.length])

  function next(): void {
    if (!more || joined.length >= first + 2 * perPage) return go(page + 1)
    // A short page is filled and stays: turning would skip its missing rows.
    if (rows.length === perPage) turnTo.current = { row: first + perPage, after: batches.length }
    void loadNext().then((ok) => {
      if (!ok) turnTo.current = null
    })
  }

  if (batches.length === 0) {
    if (error !== undefined) {
      const rateLimited =
        typeof error === 'object' && error !== null && 'status' in error && error.status === 429
      return (
        <p role="alert" className="py-6 text-center text-[13px] text-destructive">
          {rateLimited
            ? failureReason(error)
            : "Hugging Face couldn't be reached. Check your connection and press Enter to try again."}
        </p>
      )
    }
    return (
      <p role="status" className={emptyText}>
        Searching…
      </p>
    )
  }
  if (joined.length === 0) return <p className={emptyText}>No GGUF models match “{query}”</p>

  const pages = page + 1 + (hasNext ? 1 : 0)
  return (
    <div className="flex flex-col">
      <ul
        ref={listRef}
        aria-label="Search results"
        // A new element for each page, so useListPages measures its room again at each turn, which a list whose top
        // has moved needs. While a pager shows the list keeps a full page of height, so the arrows stay put.
        key={page}
        style={pages > 1 ? { minHeight: perPage * rowHeight } : undefined}
        className="flex flex-col"
      >
        {rows.map((repo) => (
          <HfRepoRow
            key={repo.id}
            repo={repo}
            open={openId === repo.id}
            onToggle={() => setOpenId(openId === repo.id ? null : repo.id)}
          />
        ))}
      </ul>
      {error !== undefined && (
        <p role="alert" className="pt-2 text-[12.5px] text-destructive">
          {failureReason(error)}
        </p>
      )}
      <Pager
        page={page}
        pages={pages}
        text={`Page ${page + 1}`}
        busy={loading}
        onPage={(to) => {
          if (to > page) return next()
          turnTo.current = null
          go(to)
        }}
      />
    </div>
  )
}
