import { useEffect, useId, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { HfResults } from './HfResults'
import { SuggestedList } from './SuggestedList'
import { useSetup } from './useSetup'
import type { Sort } from './searchRows'
import { Button } from '@app/ui/button'
import { Dropdown } from '@app/ui/Dropdown'
import { SettingGroup } from '@app/ui/SettingGroup'

const minQuery = 2
const maxQuery = 100
const debounceMs = 400
// Trending first: sorting by downloads alone buried new releases, which have none yet.
const sorts: readonly { value: Sort; label: string }[] = [
  { value: 'trending', label: 'Trending' },
  { value: 'downloads', label: 'Most downloaded' },
  { value: 'newest', label: 'Newest' }
]

/**
 * The models we suggest, and a search of Hugging Face that runs 400 ms after the last key, or at once on Enter.
 * Its own component so the catalog is read only while its page is open; the search and the open results are local
 * and reset with it.
 */
export function GetMoreModels({ focusSearch = false }: { focusSearch?: boolean }): React.JSX.Element {
  const { catalog, downloads, failed, retry } = useSetup()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('trending')
  const sortLabel = useId()
  // Enter again remounts the results: a failed search is asked again, an answered one comes from the cache.
  const [attempt, setAttempt] = useState(0)

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const field = useRef<HTMLInputElement>(null)
  // Only when the page was opened from the list; opened directly, the dialog's own first focus stays.
  useEffect(() => {
    if (focusSearch) field.current?.focus()
  }, [focusSearch])

  function stopTimer(): void {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => stopTimer, [])

  function change(next: string): void {
    setText(next)
    stopTimer()
    const trimmed = next.trim()
    if (trimmed === '') {
      setQuery('')
    } else if (trimmed.length >= minQuery && trimmed.length <= maxQuery) {
      timer.current = setTimeout(() => setQuery(trimmed), debounceMs)
    }
  }

  function tryAgain(): void {
    // The button goes while core is asked again.
    field.current?.focus()
    retry()
  }

  function submit(event: React.FormEvent): void {
    event.preventDefault()
    const trimmed = text.trim()
    if (trimmed.length < minQuery || trimmed.length > maxQuery) return
    stopTimer()
    setQuery(trimmed)
    setAttempt((count) => count + 1)
  }

  return (
    // The dialog's content has 24px under it; the pages leave 14px (useListPages), so 10px of it is taken back here.
    <div className="-mb-2.5 flex flex-col gap-3">
      <form role="search" aria-label="Search Hugging Face" onSubmit={submit}>
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            ref={field}
            aria-label="Search Hugging Face"
            placeholder="Search Hugging Face"
            value={text}
            maxLength={maxQuery * 2}
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || text === '') return
              // Settings would close on Escape; with text in the box it only clears the box.
              event.stopPropagation()
              event.preventDefault()
              stopTimer()
              setText('')
              setQuery('')
            }}
            className="h-9 w-full rounded-md border border-input bg-transparent pr-3 pl-9 text-[13px] outline-none placeholder:text-muted-foreground"
          />
        </div>
      </form>

      {query !== '' ? (
        <SettingGroup
          title="Results"
          action={
            <>
              <span id={sortLabel} className="sr-only">
                Sort by
              </span>
              <Dropdown value={sort} options={sorts} onChange={setSort} labelledBy={sortLabel} />
            </>
          }
        >
          <HfResults key={`${attempt}:${sort}:${query}`} query={query} sort={sort} />
        </SettingGroup>
      ) : !catalog && failed ? (
        <div role="alert" className="flex items-center justify-center gap-2 py-6 text-sm">
          <span className="text-muted-foreground">Couldn&apos;t load the suggestions.</span>
          <Button variant="outline" size="sm" onClick={tryAgain}>
            Try again
          </Button>
        </div>
      ) : !catalog ? (
        <p role="status" className="py-6 text-center text-[13px] text-muted-foreground">
          Loading the list…
        </p>
      ) : (
        <SuggestedList catalog={catalog} downloads={downloads} />
      )}
    </div>
  )
}
