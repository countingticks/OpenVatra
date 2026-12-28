import { describe, expect, it } from 'vitest'
import type { MessageStats } from '@app/core/generated'
import {
  answerCopyText,
  searchProgressLine,
  shortFile,
  shortSite,
  siteOf,
  speedText,
  statsLine,
  thoughtLabel
} from '@app/features/runs/answerText'

const stats: MessageStats = {
  promptTokens: 412,
  answerTokens: 286,
  exact: true,
  tokensPerSecond: 0,
  firstTokenMs: 0,
  durationMs: 7500,
  contextSize: 8192,
  reasoningMs: 0
}

describe('answerText', () => {
  it('leaves the speed out of the stats line when there is none', () => {
    expect(statsLine(stats)).toBe('412 in · 286 out · 7.5 s')
  })

  it.each([
    [37.6, '38 tok/s'],
    [0.2, '']
  ])('speedText(%s) is "%s"', (tokensPerSecond, text) => {
    expect(speedText({ ...stats, tokensPerSecond })).toBe(text)
  })

  it.each([
    [undefined, 'Thoughts'],
    [400, 'Thought for 1 s'],
    [12_000, 'Thought for 12 s']
  ])('thoughtLabel(%s) is %s', (ms, label) => {
    expect(thoughtLabel(ms)).toBe(label)
  })

  it('copies the text parts without the reasoning', () => {
    expect(
      answerCopyText([
        { kind: 'reasoning', text: 'hmm' },
        { kind: 'text', text: 'Hi' }
      ])
    ).toBe('Hi')
  })

  it.each([
    [{ stage: 'queries', pages: 0 }, 'Writing searches…'],
    [{ stage: 'searching', pages: 0 }, 'Searching…'],
    [{ stage: 'reading', pages: 3 }, 'Reading 3 pages…'],
    [{ stage: 'reading', pages: 1 }, 'Reading 1 page…']
  ] as const)('says %j as "%s"', (search, line) => {
    expect(searchProgressLine(search)).toBe(line)
  })

  it.each([
    ['freshful.ro', 'freshful'],
    ['en.wikipedia.org', 'wikipedia'],
    ['bbc.co.uk', 'bbc'],
    ['shop.example.com.au', 'example'],
    ['service.gov.uk', 'service'],
    ['gov.uk', 'gov.uk'],
    ['t.co', 't'],
    ['example.com.', 'example'],
    ['127.0.0.1', '127.0.0.1'],
    ['[::1]', '[::1]'],
    ['localhost', 'localhost']
  ])('shortens the site %s to %s', (site, name) => {
    expect(shortSite(site)).toBe(name)
  })

  it.each([
    ['report.pdf', 'report'],
    ['archive.tar.gz', 'archive.tar'],
    ['notes', 'notes'],
    ['.env', '.env'],
    ['name.', 'name.']
  ])('shortens the file name %s to %s', (file, name) => {
    expect(shortFile(file)).toBe(name)
  })

  it.each([
    ['https://www.a.org/x', 'a.org'],
    ['http://b.com:8080/', 'b.com'],
    ['not a url', 'not a url']
  ])('names the site of %s as %s', (url, site) => {
    expect(siteOf(url)).toBe(site)
  })
})
