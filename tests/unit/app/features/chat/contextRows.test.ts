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

describe('contextRows', () => {
  /** A context with every part above 0. */
  const full = use(3140, 32768, {
    system: 900,
    instructions: 150,
    summary: 250,
    messages: 500,
    messageCount: 6,
    files: 200,
    images: 640,
    search: 400,
    passages: 100
  })

  it('splits the context of a plain chat into system prompt, messages and free space', () => {
    const rows = contextRows(use(3140, 32768, { system: 900, messages: 2240, messageCount: 6 }))

    expect(rows).toEqual([
      { key: 'system', label: 'System prompt', tokens: 900, estimated: false },
      { key: 'messages', label: 'Messages (6)', tokens: 2240, estimated: false },
      { key: 'free', label: 'Free', tokens: 29628, estimated: false }
    ])
  })

  it('has a row for every part above 0, which add up to the size', () => {
    const rows = contextRows(full)

    expect(rows.map((row) => [row.key, row.label, row.tokens])).toEqual([
      ['system', 'System prompt', 900],
      ['instructions', 'Your instructions', 150],
      ['summary', 'Summary of earlier messages', 250],
      ['messages', 'Messages (6)', 500],
      ['files', 'Attached files', 200],
      ['images', 'Images', 640],
      ['search', 'Web search results', 400],
      ['passages', 'Passages from files and chat', 100],
      ['free', 'Free', 29628]
    ])
    expect(rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(32768)
  })

  it.each([
    ['used', 'free'],
    ['system', 'system'],
    ['instructions', 'instructions'],
    ['summary', 'summary'],
    ['messages', 'messages'],
    ['files', 'files'],
    ['images', 'images'],
    ['search', 'search'],
    ['passages', 'passages']
  ])('marks one row alone when %s is estimated', (name, key) => {
    const marked = contextRows({ ...full, estimated: [name] }).filter((row) => row.estimated)

    expect(marked.map((row) => row.key)).toEqual([key])
  })

  it('leaves nothing free when more is used than the size', () => {
    const rows = contextRows(use(40000, 32768, { system: 900, messages: 39100, messageCount: 6 }))

    expect(rows.at(-1)).toMatchObject({ key: 'free', tokens: 0 })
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
