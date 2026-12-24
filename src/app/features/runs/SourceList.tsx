import type { WebSearch } from '@app/core/generated'
import { isWebUrl } from '@app/ui/webUrl'
import { siteOf } from './answerText'

/**
 * Under an answer: why its search failed, or, for an answer stored before sentences were linked to their pages, the
 * pages its search found, each a link that opens in the browser.
 */
export function SourceList({ search }: { search: WebSearch }): React.JSX.Element | null {
  if (search.failed) {
    return (
      <p className="mt-3 text-sm text-muted-foreground select-text">
        Search failed: {search.failed} Answered without it.
      </p>
    )
  }
  if (search.linked || search.sources.length === 0) return null
  return (
    <div className="mt-3 text-sm select-text">
      <p className="font-medium">Sources:</p>
      <ul aria-label="Sources" className="mt-1 list-disc space-y-0.5 pl-5">
        {search.sources.map((source) => {
          const site = siteOf(source.url)
          const title = source.title || site
          return (
            <li key={source.n}>
              {isWebUrl(source.url) ? (
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-sm text-primary underline underline-offset-2 focus-visible:bg-focus-fill focus-visible:outline-hidden"
                >
                  {title}
                </a>
              ) : (
                title
              )}
              <span className="text-muted-foreground"> — {site}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
