import { describe, expect, it } from 'vitest'
import { contextOptions, shownContext } from '@app/features/models/contextOptions'

const all = [16384, 32768, 65536, 131072, 262144, 1048576]

describe('contextOptions', () => {
  it.each([
    [null, 1048576, all, true],
    [1024, 1024, [], false],
    [8192, 8192, [], true],
    [40960, 40960, [16384, 32768], true],
    [131072, 131072, all.slice(0, 4), true],
    [1048576, 1048576, all, true],
    [10485760, 1048576, all, true]
  ])('for a maximum of %s: limit %s, presets %j, custom %s', (max, limit, presets, custom) => {
    expect(contextOptions(max)).toEqual({ limit, presets, custom })
  })
})

describe('shownContext', () => {
  it.each([
    [200000, 131072, 131072],
    [200000, 40960, 40960],
    [8192, 40960, 8192],
    [4096, 1024, undefined],
    [null, 40960, undefined],
    [undefined, 40960, undefined],
    [200000, null, 200000]
  ])('shows a stored %s of a model with maximum %s as %s', (stored, max, shown) => {
    expect(shownContext(stored, contextOptions(max))).toBe(shown)
  })
})
