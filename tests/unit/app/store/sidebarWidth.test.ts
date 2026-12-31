import { describe, expect, it } from 'vitest'
import { parseSidebarWidth } from '@app/store/sidebarWidth'

describe('parseSidebarWidth', () => {
  it.each([
    [null, null],
    ['', null],
    ['wide', null],
    ['NaN', null],
    ['Infinity', null],
    ['300', 300],
    ['300.6', 301],
    ['50', 200],
    ['9999', 400]
  ])('reads %j as %j', (text, width) => {
    expect(parseSidebarWidth(text)).toBe(width)
  })
})
