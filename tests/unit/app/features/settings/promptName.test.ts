import { describe, expect, it } from 'vitest'
import { savedName, typedName } from '@app/features/settings/promptName'

describe('typedName', () => {
  it.each([
    ['My Weekly Plan', 'my-weekly-plan'],
    ['my ', 'my-'],
    ['my- ', 'my-'],
    ['my -plan', 'my-plan'],
    ['  My Weekly - Plan ', 'my-weekly-plan-'],
    ['a--b', 'a--b'],
    [' ', ''],
    [' -a', '-a'],
    ['REZUMĂ', 'rezumă'],
    ['a_b.c', 'a_b.c'],
    ['a\u00a0b', 'a-b']
  ])('%j is %j', (text, expected) => {
    expect(typedName(text)).toBe(expected)
  })
})

describe('savedName', () => {
  it.each([
    ['my-', 'my'],
    ['my--', 'my'],
    ['-', ''],
    ['a-b', 'a-b']
  ])('%j is %j', (text, expected) => {
    expect(savedName(text)).toBe(expected)
  })
})
