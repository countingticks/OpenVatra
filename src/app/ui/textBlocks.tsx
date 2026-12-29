import type { ReactElement, ReactNode } from 'react'

export interface Stretch {
  from: number
  to: number
}

/** How many lines a block of a long text has: few enough to lay out quickly, enough that there aren't thousands. */
const blockLines = 50
/** How many blocks a group has. */
const groupBlocks = 15

/**
 * On each block, inside an element with `group/file`. One block out of view is not laid out or painted, which for a long
 * text takes longer than a frame, once `data-drawn` is on that element: by then each block has been drawn once, so the
 * browser knows its height and nothing moves while scrolling.
 */
export const blockClass =
  'block [contain-intrinsic-size:auto_1000px] group-data-drawn/file:[content-visibility:auto]'

/** The text in blocks of whole lines, each with its line ends; together they are the text. */
export function textBlocks(text: string): Stretch[] {
  const blocks: Stretch[] = []
  let from = 0
  let lines = 0
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    if (++lines % blockLines > 0) continue
    blocks.push({ from, to: at + 1 })
    from = at + 1
  }
  if (from < text.length || blocks.length === 0) blocks.push({ from, to: text.length })
  return blocks
}

/**
 * The drawn blocks in groups that are skipped as one. The browser goes over every block it skips on each frame while the
 * panel's edge is dragged, and with hundreds of them that alone takes longer than a frame.
 */
export function blockGroups(blocks: readonly ReactElement[], Group: 'div' | 'span'): ReactNode {
  if (blocks.length <= groupBlocks) return blocks
  return Array.from({ length: Math.ceil(blocks.length / groupBlocks) }, (_, at) => (
    <Group key={at} className={blockClass}>
      {blocks.slice(at * groupBlocks, (at + 1) * groupBlocks)}
    </Group>
  ))
}

/**
 * A part of a text with the marked stretch of it in an element of its own (`data-place`), to scroll to: it looks like the
 * text around it. `at` is the part's place in the whole text.
 */
export function marked(part: string, at: number, mark: Stretch | null): ReactNode {
  const from = Math.max(0, (mark?.from ?? 0) - at)
  const to = Math.min(part.length, (mark?.to ?? 0) - at)
  if (from >= to) return part
  return (
    <>
      {part.slice(0, from)}
      <span data-place="">{part.slice(from, to)}</span>
      {part.slice(to)}
    </>
  )
}
