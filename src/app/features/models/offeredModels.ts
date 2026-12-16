import type { CatalogEntry, CatalogView } from './catalogView'

export type ModelWord = 'Smartest' | 'Balanced' | 'Fastest'

export interface OfferedModel {
  entry: CatalogEntry
  /** null when it is the only one. */
  word: ModelWord | null
}

/** Up to three models to choose from, in the order Smartest, Balanced, Fastest; [] when none runs on this PC. */
export function offeredModels(catalog: CatalogView): OfferedModel[] {
  const chat = catalog.entries.filter((entry) => entry.tags.includes('chat'))
  const fits = chat.filter((entry) => entry.fit === 'fits')
  const pool = fits.length > 0 ? fits : chat.filter((entry) => entry.fit === 'slower')
  const smartest = pool.find((entry) => entry.id === catalog.recommended)
  if (!smartest) return []

  const smaller = pool.filter((entry) => entry.needsGB < smartest.needsGB)
  // The first one wins a tie, which keeps the catalog's order.
  const fastest = smaller.reduce<CatalogEntry | null>(
    (best, entry) => (best === null || entry.needsGB < best.needsGB ? entry : best),
    null
  )
  const balanced = smaller
    .filter((entry) => entry !== fastest)
    .reduce<CatalogEntry | null>(
      (best, entry) => (best === null || entry.rank > best.rank ? entry : best),
      null
    )

  if (!fastest && !balanced) return [{ entry: smartest, word: null }]
  const offered: OfferedModel[] = [{ entry: smartest, word: 'Smartest' }]
  if (balanced) offered.push({ entry: balanced, word: 'Balanced' })
  if (fastest) offered.push({ entry: fastest, word: 'Fastest' })
  return offered
}
