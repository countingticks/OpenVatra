import { contextMax, contextMin } from './modelText'

const presetSizes = [16384, 32768, 65536, 131072, 262144, 1048576] as const

export interface ContextOptions {
  /** The largest size to offer. */
  limit: number
  /** The preset sizes at or below the limit, smallest first. */
  presets: readonly number[]
  /** Whether Custom is offered: false when the limit is under contextMin. */
  custom: boolean
}

/** What the Context choice offers for a model; null = its maximum is unknown. */
export function contextOptions(maxContext: number | null): ContextOptions {
  const limit = Math.min(maxContext ?? contextMax, contextMax)
  return { limit, presets: presetSizes.filter((size) => size <= limit), custom: limit >= contextMin }
}

/** The size to show for a stored one; undefined = show Auto. */
export function shownContext(stored: number | null | undefined, options: ContextOptions): number | undefined {
  if (typeof stored !== 'number' || !options.custom) return undefined
  return Math.min(stored, options.limit)
}
