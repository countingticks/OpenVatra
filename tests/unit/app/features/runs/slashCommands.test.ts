// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  commandNames,
  matchCommands,
  slashQuery,
  type CommandName,
  type SlashCommand
} from '@app/features/runs/slashCommands'

const command = (name: CommandName): SlashCommand => ({
  name,
  description: '',
  disabled: null,
  run: () => {}
})

describe('commandNames', () => {
  it('is the list core refuses as the name of a prompt, in the same order', () => {
    const list = new URL('../../../../../core/internal/prompts/testdata/commands.json', import.meta.url)
    expect(commandNames).toEqual(JSON.parse(readFileSync(list, 'utf-8')))
  })
})

describe('slashQuery', () => {
  it.each([
    ['/', { name: '', args: null }],
    ['/Com', { name: 'com', args: null }],
    ['/compact dates', { name: 'compact', args: 'dates' }],
    ['/compact ', { name: 'compact', args: '' }],
    ['/compact a\nb', null],
    ['hi /c', null],
    ['//', null],
    ['', null]
  ])('%j is %j', (text, expected) => {
    expect(slashQuery(text)).toEqual(expected)
  })
})

describe('matchCommands', () => {
  const commands = [command('compact'), command('branch')]

  it('keeps the commands starting with the query, in order', () => {
    expect(matchCommands(commands, { name: 'c', args: null }).map((c) => c.name)).toEqual(['compact'])
    expect(matchCommands(commands, { name: '', args: null }).map((c) => c.name)).toEqual([
      'compact',
      'branch'
    ])
  })

  it('finds none for a query nothing starts with', () => {
    expect(matchCommands(commands, { name: 'x', args: null })).toEqual([])
  })

  it('keeps only the exact name once arguments follow, and none for a prefix', () => {
    expect(matchCommands(commands, { name: 'compact', args: 'dates' }).map((c) => c.name)).toEqual([
      'compact'
    ])
    expect(matchCommands(commands, { name: 'comp', args: 'x' })).toEqual([])
  })
})
