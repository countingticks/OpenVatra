import { describe, expect, it } from 'vitest'
import type { ContextUse } from '@app/core/generated'
import { contextRows, withLive } from '@app/features/chat/contextRows'

const use = (used: number, size: number, parts: Partial<ContextUse['parts']> = {}): ContextUse => ({
  rev: 0,
  used,
  size,
  parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0, ...parts },
  estimated: []
})

const tokens = (context: ContextUse): Record<string, number> =>
  Object.fromEntries(contextRows(context).map((row) => [row.key, row.tokens]))

describe('contextRows', () => {
  it('splits the context into system prompt, messages and free space', () => {
    const rows = contextRows(use(3140, 32768, { system: 900, messageCount: 6 }))

    expect(rows).toEqual([
      { key: 'system', label: 'System prompt', tokens: 900, estimated: false },
      { key: 'messages', label: 'Messages (6)', tokens: 2240, estimated: false },
      { key: 'free', label: 'Free', tokens: 29628, estimated: false }
    ])
  })

  it('adds web search and attached files, taking their tokens out of the messages', () => {
    const rows = contextRows(use(3140, 32768, { system: 900, messageCount: 6, search: 500, files: 200 }))

    expect(rows.map((row) => [row.key, row.tokens])).toEqual([
      ['system', 900],
      ['messages', 1540],
      ['search', 500],
      ['files', 200],
      ['free', 29628]
    ])
    expect(rows[2].label).toBe('Web search results')
    expect(rows[3].label).toBe('Attached files')
  })

  it.each([
    ['nothing', [], []],
    ['used and messages', ['used', 'messages'], ['messages', 'free']],
    [
      'all',
      ['used', 'system', 'messages', 'search', 'files'],
      ['system', 'messages', 'search', 'files', 'free']
    ]
  ])('marks the estimated rows when %s is estimated', (_case, estimated, rows) => {
    const context = { ...use(3140, 32768, { system: 900, search: 500, files: 200 }), estimated }

    expect(
      contextRows(context)
        .filter((row) => row.estimated)
        .map((row) => row.key)
    ).toEqual(rows)
  })

  it('never goes below 0: used below the system prompt, used above the size', () => {
    expect(tokens(use(100, 32768, { system: 900 })).messages).toBe(0)
    expect(tokens(use(40000, 32768)).free).toBe(0)
  })
})

describe('withLive', () => {
  it('returns the context unchanged without a live answer', () => {
    const context = use(100, 1000)
    expect(withLive(context, undefined)).toBe(context)
  })

  const live = { text: 'abcdefg', reasoning: 'abcdefg', n: 1, reasoningAt: null }

  it('adds the estimate of text and reasoning to used and to messages, which it names', () => {
    expect(withLive(use(100, 1000, { messages: 60 }), live)).toEqual({
      ...use(104, 1000, { messages: 64 }),
      estimated: ['used', 'messages']
    })
  })

  it('names used and messages once in a context that is already an estimate', () => {
    const context = { ...use(100, 1000), estimated: ['used', 'system', 'messages'] }

    expect(withLive(context, live).estimated).toEqual(['used', 'system', 'messages'])
  })

  it.each([
    ['an exact context stays exact', []],
    ['an estimated context stays estimated', ['used', 'system']]
  ])("adds the server's own count of the answer: %s", (_case, estimated) => {
    const context = { ...use(100, 1000, { messages: 60 }), estimated }

    expect(withLive(context, { ...live, tokens: { answer: 20, thinking: 5 } })).toEqual({
      ...use(125, 1000, { messages: 85 }),
      estimated
    })
  })

  it('returns the context unchanged for an empty answer', () => {
    const context = use(100, 1000)

    expect(withLive(context, { ...live, text: '', reasoning: '' })).toBe(context)
  })
})
