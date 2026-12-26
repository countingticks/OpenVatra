import { describe, expect, it } from 'vitest'
import { linkUrl, passageUrl } from '@app/features/runs/passageUrl'

const page = 'https://a.example/p'
const words = (from: number, to: number, join = ' '): string =>
  Array.from({ length: to - from + 1 }, (_, i) => `w${from + i}`).join(join)
const list = (from: number, to: number): string => words(from, to, '%20')

describe('passageUrl', () => {
  it.each([
    ['a paragraph of 20 words', words(1, 20), `text=${list(1, 8)},${list(13, 20)}&text=${list(1, 8)}`],
    ['one of 16 words', words(1, 16), `text=${list(1, 16)}`],
    ['one of 17 words', words(1, 17), `text=${list(1, 8)},${list(10, 17)}&text=${list(1, 8)}`],
    [
      'a heading, a list item and a paragraph',
      '## The history of the tower\n- It opened in 1889 to the public\nIt has three floors and a lift.',
      'text=The%20history%20of%20the%20tower,It%20has%20three%20floors%20and%20a%20lift' +
        '&text=The%20history%20of%20the%20tower'
    ],
    [
      'a table row whose first cell is one word',
      'Height\tThe tower is 330 metres tall',
      'text=The%20tower%20is%20330%20metres%20tall'
    ],
    [
      'only short blocks: the first of those with the most words',
      'Height\n330 metres\nTallest in town\nBuilt long ago',
      'text=Tallest%20in%20town'
    ],
    [
      'punctuation inside a term',
      'Costs, fees & taxes: a well-known 5% rate, they say.',
      'text=Costs%2C%20fees%20%26%20taxes%3A%20a%20well%2Dknown%205%25%20rate%2C%20they%20say'
    ],
    [
      'Romanian diacritics',
      'Țara și munții sunt frumoși.',
      'text=%C8%9Aara%20%C8%99i%20mun%C8%9Bii%20sunt%20frumo%C8%99i'
    ]
  ])('%s', (_name, passage, fragment) => {
    expect(passageUrl(page, passage)).toBe(`${page}#:~:${fragment}`)
  })

  it('gives the address back when the passage has no words', () => {
    expect(passageUrl(page, '- \n—')).toBe(page)
  })

  it('cuts a Japanese sentence without spaces by its words', () => {
    const sentence =
      '東京タワーは1958年に完成した電波塔で高さは333メートルあり多くの観光客が毎年訪れる人気の場所です'
    const start =
      '%E6%9D%B1%E4%BA%AC%E3%82%BF%E3%83%AF%E3%83%BC%E3%81%AF1958%E5%B9%B4%E3%81%AB%E5%AE%8C%E6%88%90%E3%81%97%E3%81%9F%E9%9B%BB%E6%B3%A2'
    const end =
      '%E5%AE%A2%E3%81%8C%E6%AF%8E%E5%B9%B4%E8%A8%AA%E3%82%8C%E3%82%8B%E4%BA%BA%E6%B0%97%E3%81%AE%E5%A0%B4%E6%89%80%E3%81%A7%E3%81%99'

    expect(passageUrl(page, sentence)).toBe(`${page}#:~:text=${start},${end}&text=${start}`)
    expect(start.length).toBeLessThan(encodeURIComponent(sentence).length)
  })

  it.each([
    ['#part', `${page}#part`, `${page}#part:~:text=`],
    ['#:~:text=old', `${page}#:~:text=old`, `${page}#:~:text=`],
    ['#part:~:text=old', `${page}#part:~:text=old`, `${page}#part:~:text=`]
  ])('an address with %s', (_name, url, expected) => {
    expect(passageUrl(url, 'one two three four')).toBe(`${expected}one%20two%20three%20four`)
  })

  describe('over 2,000 characters', () => {
    /** Twenty words of `length` letters; the first eight and the last eight, as they are encoded. */
    const long = (length: number): { passage: string; start: string; end: string } => {
      const word = (i: number): string => String.fromCharCode(97 + i).repeat(length)
      const all = Array.from({ length: 20 }, (_, i) => word(i))
      return { passage: all.join(' '), start: all.slice(0, 8).join('%20'), end: all.slice(-8).join('%20') }
    }

    it('drops the second directive first', () => {
      const { passage, start, end } = long(80)

      const result = passageUrl(page, passage)

      expect(result).toBe(`${page}#:~:text=${start},${end}`)
      expect(result.length).toBeLessThanOrEqual(2000)
    })

    it('then the end term', () => {
      const { passage, start } = long(125)

      const result = passageUrl(page, passage)

      expect(result).toBe(`${page}#:~:text=${start}`)
      expect(result.length).toBeLessThanOrEqual(2000)
    })

    it('then the fragment', () => {
      const result = passageUrl(page, long(250).passage)

      expect(result).toBe(page)
      expect(result.length).toBeLessThanOrEqual(2000)
    })
  })
})

describe('linkUrl', () => {
  it.each([
    ['an address', page],
    ['an address with #top', `${page}#top`]
  ])('names the page of a PDF: %s', (_name, url) => {
    expect(linkUrl(url, { text: 'one two three four', page: 12 })).toBe(`${page}#page=12`)
  })

  it('is the passage link without a page', () => {
    const text = 'one two three four'

    expect(linkUrl(`${page}#top`, { text })).toBe(passageUrl(`${page}#top`, text))
  })
})
