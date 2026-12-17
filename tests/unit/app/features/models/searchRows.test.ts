import { describe, expect, it } from 'vitest'
import { joinBatches, searchRows } from '@app/features/models/searchRows'
import type { HfSearchBody, Repo } from '@app/core/generated'

const repo = (n: number): Repo => ({
  id: `o/r${n}`,
  owner: 'o',
  name: `r${n}`,
  tags: [],
  downloads: 0,
  likes: 0,
  updatedAt: '2026-11-10T12:00:00Z',
  quants: 1,
  gated: false
})
const batch = (from: number, count: number, hasMore: boolean, page: number): HfSearchBody => ({
  repos: Array.from({ length: count }, (_, i) => repo(from + i)),
  hasMore,
  page
})
const first = batch(1, 10, true, 0)
const second = batch(11, 10, true, 1)
const third = batch(21, 5, false, 2)

describe('searchRows', () => {
  it('ends on the last batch with no next page', () => {
    const page = searchRows([first, second, third], 21, 7)
    expect(page.rows.map((r) => r.id)).toEqual(['o/r22', 'o/r23', 'o/r24', 'o/r25'])
    expect([page.short, page.hasNext]).toEqual([false, false])
  })

  it.each([
    [[first], 6, 3, 3, false, true],
    [[first], 9, 3, 1, true, true],
    [[first], 0, 12, 10, true, true],
    [[first, second], 12, 12, 8, true, true]
  ])(
    'batches %#: from %i, %i a page: %i rows, short %s, next %s',
    (batches, from, perPage, rows, short, next) => {
      const page = searchRows(batches, from, perPage)
      expect([page.rows.length, page.short, page.hasNext]).toEqual([rows, short, next])
    }
  )

  it('lists a repo that is in two batches once, at its first place', () => {
    const overlap = batch(10, 3, false, 1)
    const ids = joinBatches([batch(8, 3, true, 0), overlap]).map((r) => r.id)
    expect(ids).toEqual(['o/r8', 'o/r9', 'o/r10', 'o/r11', 'o/r12'])
  })
})
