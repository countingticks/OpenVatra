import type { HfSearchBody, Repo, SearchHfApiArg } from '@app/core/generated'

export type Sort = NonNullable<SearchHfApiArg['sort']>

/** The batches in order as one list; a repo that comes twice keeps its first place. */
export function joinBatches(batches: readonly HfSearchBody[]): Repo[] {
  const seen = new Set<string>()
  const joined: Repo[] = []
  for (const batch of batches) {
    for (const repo of batch.repos) {
      if (seen.has(repo.id)) continue
      seen.add(repo.id)
      joined.push(repo)
    }
  }
  return joined
}

export interface SearchRows {
  rows: Repo[]
  /** The page isn't full and Hugging Face has more: the next batch is needed. */
  short: boolean
  /** A page follows. */
  hasNext: boolean
}

/** The page of `perPage` rows that starts at row `first` of the joined batches. */
export function searchRows(batches: readonly HfSearchBody[], first: number, perPage: number): SearchRows {
  const joined = joinBatches(batches)
  const more = batches.length > 0 && batches[batches.length - 1].hasMore
  const rows = joined.slice(first, first + perPage)
  return { rows, short: rows.length < perPage && more, hasNext: joined.length > first + perPage || more }
}
