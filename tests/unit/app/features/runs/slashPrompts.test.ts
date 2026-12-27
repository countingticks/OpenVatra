import { describe, expect, it } from 'vitest'
import type { PromptItem } from '@app/core/generated'
import { matchPrompts, pickName, slashWord, type SlashWord } from '@app/features/runs/slashPrompts'

const prompt = (name: string): PromptItem => ({
  name,
  body: 'x',
  description: '',
  persona: false,
  updatedAt: 0
})

/** The word at the caret, which `marked` shows as a `|`. */
function at(marked: string): { text: string; word: SlashWord | null } {
  const caret = marked.indexOf('|')
  const text = marked.replace('|', '')
  return { text, word: slashWord(text, caret) }
}

describe('slashWord', () => {
  it.each([
    ['/su|', { start: 0, end: 3, name: 'su' }],
    ['a /su|', { start: 2, end: 5, name: 'su' }],
    ['a\n/|', { start: 2, end: 3, name: '' }],
    ['/su|m b', { start: 0, end: 4, name: 'sum' }],
    ['/su|.', { start: 0, end: 3, name: 'su' }],
    ['/REZ|', { start: 0, end: 4, name: 'rez' }],
    // The same word as "rezumă", typed as `a` with a combining breve.
    ['/rezuma\u0306|', { start: 0, end: 8, name: 'rezumă' }]
  ])('finds the word in %j', (marked, word) => {
    expect(at(marked).word).toEqual(word)
  })

  it.each(['a/su|', '|/su', '/su |', '/us|r/bin', '1/2|', '//|', '|'])('finds none in %j', (marked) => {
    expect(at(marked).word).toBeNull()
  })
})

describe('matchPrompts', () => {
  const prompts = ['weekly-sum', 'summary', 'sum', 'tutor'].map(prompt)

  it.each([
    ['', ['weekly-sum', 'summary', 'sum', 'tutor']],
    ['sum', ['summary', 'sum', 'weekly-sum']],
    ['tu', ['tutor']],
    ['zz', []]
  ])('finds %j', (name, names) => {
    expect(matchPrompts(prompts, name).map((found) => found.name)).toEqual(names)
  })
})

describe('pickName', () => {
  it.each([
    ['at the end', 'see /su|', 'see /summary |'],
    ['before a space', '/su| of this', '/summary |of this'],
    ['before a full stop', 'see /su|.', 'see /summary|.'],
    ['before a line break', '/su|\nthis', '/summary |\nthis'],
    ['from the middle of the word', 'a /s|umm b', 'a /summary |b']
  ])('puts the name %s', (_, marked, picked) => {
    const { text, word } = at(marked)

    const { from, to, insert, caret } = pickName(text, word!, 'summary')

    const next = text.slice(0, from) + insert + text.slice(to)
    expect(`${next.slice(0, caret)}|${next.slice(caret)}`).toBe(picked)
  })
})
