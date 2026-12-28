import { describe, expect, it } from 'vitest'
import type { ContextUse } from '@app/core/generated'
import { contextView, type ContextView } from '@app/features/chat/contextRows'

const contextOf = (
  used: number,
  size: number,
  parts: Partial<ContextUse['parts']> = {},
  extra: Partial<ContextUse> = {}
): ContextUse => ({
  rev: 0,
  used,
  size,
  parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0, ...parts },
  estimated: [],
  answerRoom: 4096,
  summariseAt: 23757,
  ...extra
})

/** A context of `size` with `used` in its messages. */
const sized = (size: number, used: number, extra: Partial<ContextUse> = {}): ContextUse =>
  contextOf(used, size, { messages: used, messageCount: 4 }, extra)

/** Every part above 0: 19,892 tokens of 32,768. */
const full = contextOf(19892, 32768, {
  system: 61,
  instructions: 335,
  summary: 1204,
  messages: 5118,
  messageCount: 12,
  files: 4797,
  images: 974,
  search: 5943,
  passages: 1460
})

const answer = (answerTokens: number, thinking: number): Parameters<typeof contextView>[1] => ({
  text: answerTokens ? 'answer' : '',
  reasoning: thinking ? 'thought' : '',
  tokens: { answer: answerTokens, thinking }
})

const row = (view: ContextView, key: string): ContextView['rows'][number] | undefined =>
  view.rows.find((entry) => entry.key === key)

/** The view, checked to add up: the rows are the size, or used when that is over it. */
const view = (context: ContextUse, live?: Parameters<typeof contextView>[1]): ContextView => {
  const result = contextView(context, live)
  expect(result.rows.reduce((sum, entry) => sum + entry.tokens, 0)).toBe(Math.max(context.size, result.used))
  return result
}

describe('contextView', () => {
  it('splits the context of a plain chat into system prompt, messages, the kept room and free space', () => {
    const result = view(contextOf(3140, 32768, { system: 900, messages: 2240, messageCount: 6 }))

    expect(result).toEqual({
      used: 3140,
      estimated: false,
      nearlyFull: false,
      rows: [
        { key: 'system', label: 'System prompt', tokens: 900, estimated: false },
        { key: 'messages', label: 'Messages (6)', tokens: 2240, estimated: false },
        { key: 'kept', label: 'Kept for the answer', tokens: 4096, estimated: false },
        { key: 'free', label: 'Free', tokens: 25532, estimated: false }
      ]
    })
  })

  it('has every row for a context with every part and an answer being written', () => {
    const result = view(full, answer(112, 1870))

    expect(result.rows.map((entry) => [entry.key, entry.label, entry.tokens])).toEqual([
      ['system', 'System prompt', 61],
      ['instructions', 'Your instructions', 335],
      ['summary', 'Summary of earlier messages', 1204],
      ['messages', 'Messages (13)', 5230],
      ['thinking', 'Thinking', 1870],
      ['files', 'Attached files', 4797],
      ['images', 'Images', 974],
      ['search', 'Web search results', 5943],
      ['passages', 'Passages from files and chat', 1460],
      ['kept', 'Kept for the answer', 2114],
      ['free', 'Free', 8780]
    ])
    expect(result.used).toBe(21874)
  })

  it('keeps the whole answer room and the same free space without an answer', () => {
    const result = view(full)

    expect(row(result, 'kept')?.tokens).toBe(4096)
    expect(row(result, 'free')?.tokens).toBe(8780)
    expect(row(result, 'thinking')).toBeUndefined()
  })

  it('takes from the free space once the answer is over its room', () => {
    const result = view(full, answer(5000, 0))

    expect(row(result, 'kept')).toBeUndefined()
    expect(row(result, 'free')?.tokens).toBe(7876)
  })

  it.each([
    ['without an answer', undefined, 1754],
    ['with an answer of 1,000', answer(1000, 0), 754]
  ])('cuts the kept room to what is left, %s', (_case, live, kept) => {
    const result = view(sized(16384, 14630), live)

    expect(row(result, 'kept')?.tokens).toBe(kept)
    expect(row(result, 'free')?.tokens).toBe(0)
  })

  it('keeps nothing and leaves nothing free when more is used than the size', () => {
    const result = view(sized(16384, 16841))

    expect(row(result, 'kept')).toBeUndefined()
    expect(row(result, 'free')?.tokens).toBe(0)
    expect(result.rows.reduce((sum, entry) => sum + entry.tokens, 0)).toBe(16841)
  })

  it('counts an answer as a message only from its first text on', () => {
    const thinking = view(full, { text: '', reasoning: 'abcdefg' })

    expect(row(thinking, 'messages')).toMatchObject({
      label: 'Messages (12)',
      tokens: 5118,
      estimated: false
    })
    expect(row(thinking, 'thinking')).toMatchObject({ tokens: 2, estimated: true })

    const writing = view(full, { text: 'a', reasoning: 'abcdefg' })

    expect(row(writing, 'messages')).toMatchObject({ label: 'Messages (13)', estimated: true })
  })

  it('estimates an answer without tokens and marks what holds it', () => {
    const result = view(full, { text: 'abcdefg', reasoning: 'abcdefg' })

    expect(row(result, 'messages')?.tokens).toBe(5120)
    expect(row(result, 'thinking')?.tokens).toBe(2)
    expect(result).toMatchObject({ used: 19896, estimated: true })
    expect(result.rows.filter((entry) => entry.estimated).map((entry) => entry.key)).toEqual([
      'messages',
      'thinking',
      'kept',
      'free'
    ])
  })

  it('keeps the marks of an estimated context under an exact answer, none on its thinking', () => {
    const result = view({ ...full, estimated: ['used', 'images'] }, answer(112, 1870))

    expect(result.estimated).toBe(true)
    expect(result.rows.filter((entry) => entry.estimated).map((entry) => entry.key)).toEqual([
      'images',
      'free'
    ])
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
    const result = view({ ...full, estimated: [name] })

    expect(result.rows.filter((entry) => entry.estimated).map((entry) => entry.key)).toEqual([key])
    expect(result.estimated).toBe(name === 'used')
  })

  it.each([
    ['an estimated live answer', sized(32768, 1000), { text: 'abc', reasoning: '' }, true],
    ['an estimated used that cuts it', sized(16384, 14630, { estimated: ['used'] }), undefined, true],
    ['an estimated used that leaves it whole', sized(32768, 1000, { estimated: ['used'] }), undefined, false]
  ])('marks the kept room with %s only when it holds an estimate', (_case, context, live, marked) => {
    expect(row(view(context, live), 'kept')?.estimated).toBe(marked)
  })

  it.each([
    [23756, false],
    [23757, true],
    [40000, true]
  ])('is nearly full from summariseAt on: %i', (used, nearlyFull) => {
    expect(view(sized(32768, used)).nearlyFull).toBe(nearlyFull)
  })

  it('keeps no room and is never nearly full without answerRoom and summariseAt', () => {
    const context = sized(16384, 16000, { answerRoom: undefined, summariseAt: undefined })
    const result = view(context)

    expect(row(result, 'kept')).toBeUndefined()
    expect(result.nearlyFull).toBe(false)
  })

  it('changes nothing for an empty answer', () => {
    expect(view(full, { text: '', reasoning: '', tokens: { answer: 0, thinking: 0 } })).toEqual(view(full))
    expect(view(full, { text: '', reasoning: '' })).toEqual(view(full))
  })
})
