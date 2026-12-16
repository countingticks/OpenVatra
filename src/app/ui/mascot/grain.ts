import { mascotSize } from './animation'

/** A fixed number in 0–1 for each of 256 pixels, the same in every run: the order pixels go out in. */
export const grain: readonly number[] = Array.from(
  { length: mascotSize * mascotSize },
  (_, i) => (((Math.sin(i * 127.1 + 3) * 43758.5453) % 1) + 1) % 1
)
