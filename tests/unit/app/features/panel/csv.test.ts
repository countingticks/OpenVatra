import { describe, expect, it } from 'vitest'
import { fitsTable, maxRows, readCsv, separatorOf, type CsvTable } from '@app/features/panel/csv'

const texts = ({ header, rows }: CsvTable): string[][] =>
  [header, ...rows].map((row) => row.map((cell) => cell.text))

describe('what separates the fields', () => {
  it.each([
    ['a tab in a .tsv, whatever is in it', 'a.TSV', 'a,b,c\td', '\t'],
    ['the comma', 'a.csv', 'a,b,c;d', ','],
    ['the semicolon', 'a.csv', 'a;b;c,d', ';'],
    ['the tab', 'a.csv', 'a\tb', '\t'],
    ['the bar', 'a.csv', 'a|b', '|'],
    ['not one inside quotes', 'a.csv', '"a,b,c,d";e;f', ';'],
    ['not one inside quotes with a quote in them', 'a.csv', '"a"",b,c,d";e;f', ';'],
    ['one after a quote sign in the middle of a field', 'a.csv', '5" pipe;b;c', ';'],
    ['only what the first record has', 'a.csv', 'a;b\nc,d,e,f', ';'],
    ['the comma when there is none', 'a.csv', 'a\nb;c', ','],
    ['the first of comma, semicolon, tab and bar when equal', 'a.csv', 'a|b\tc;d', ';']
  ])('is %s', (_name, name, text, separator) => {
    expect(separatorOf(name, text)).toBe(separator)
  })
})

describe('reading a table', () => {
  it.each<[string, string, string[][], string[][]]>([
    [
      'fields',
      'a,b\n1,2',
      [
        ['a', 'b'],
        ['1', '2']
      ],
      [
        ['a', 'b'],
        ['1', '2']
      ]
    ],
    ['every kind of line end', 'a\nb\r\nc\rd', [['a'], ['b'], ['c'], ['d']], [['a'], ['b'], ['c'], ['d']]],
    ['no row for a last empty line', 'a\n1\n', [['a'], ['1']], [['a'], ['1']]],
    ['an empty line in the middle', 'a\n\n1', [['a'], [''], ['1']], [['a'], [''], ['1']]],
    ['a separator in quotes', '"a,b",c', [['a,b', 'c']], [['"a,b"', 'c']]],
    ['two quotes as one', '"say ""hi""",b', [['say "hi"', 'b']], [['"say ""hi"""', 'b']]],
    ['empty quotes', '"",b', [['', 'b']], [['""', 'b']]],
    [
      'line ends in quotes',
      '"a\r\nb",c\n1,2',
      [
        ['a\r\nb', 'c'],
        ['1', '2']
      ],
      [
        ['"a\r\nb"', 'c'],
        ['1', '2']
      ]
    ],
    [
      'quotes that never close',
      'a,b\n1,"2\n3,4',
      [
        ['a', 'b'],
        ['1', '2\n3,4']
      ],
      [
        ['a', 'b'],
        ['1', '"2\n3,4']
      ]
    ],
    ['a quote at the very end that never closes', 'a,"', [['a', '']], [['a', '"']]],
    ['text after the closing quote', '"a"b,c', [['ab', 'c']], [['"a"b', 'c']]],
    ['a quote inside a field', '5" pipe,b', [['5" pipe', 'b']], [['5" pipe', 'b']]],
    [
      'a separator at the end',
      'a,\n1,',
      [
        ['a', ''],
        ['1', '']
      ],
      [
        ['a', ''],
        ['1', '']
      ]
    ],
    [
      'empty cells for the shorter rows, the header too',
      'a\n1,2,3\n4,5',
      [
        ['a', '', ''],
        ['1', '2', '3'],
        ['4', '5', '']
      ],
      [
        ['a', '', ''],
        ['1', '2', '3'],
        ['4', '5', '']
      ]
    ]
  ])('reads %s', (_name, text, expected, inFile) => {
    const table = readCsv(text, ',', null)

    expect(texts(table)).toEqual(expected)
    expect(
      [table.header, ...table.rows].map((row) => row.map(({ from, to }) => text.slice(from, to)))
    ).toEqual(inFile)
    expect(table).toMatchObject({ first: 1, total: expected.length - 1 })
  })

  const long = ['n,name', ...Array.from({ length: 12_000 }, (_, i) => `${i + 1},row ${i + 1}`)].join('\n')
  const placeOf = (row: number): number => long.indexOf(`\n${row},`) + 1

  it.each([
    ['the first without a place', null, 1],
    ['the first for a place in the header', 0, 1],
    ['the first for a place in row 5,000', placeOf(5000), 1],
    ['those around row 9,000', placeOf(9000), 6500],
    ['the last ones for the last row', placeOf(12_000), 7001]
  ])('of 12,000 rows shows 5,000: %s', (_name, around, first) => {
    const { header, rows, ...counts } = readCsv(long, ',', around)

    expect(counts).toEqual({ first, total: 12_000 })
    expect(header.map((cell) => cell.text)).toEqual(['n', 'name'])
    expect(rows).toHaveLength(maxRows)
    expect(rows[0][0].text).toBe(String(first))
    expect(rows.at(-1)?.[0].text).toBe(String(first + maxRows - 1))
    expect(long.slice(rows[0][1].from, rows[0][1].to)).toBe(`row ${first}`)
  })

  it('does not fill up a small file that would become millions of cells', () => {
    const table = readCsv(`${','.repeat(10_000)}\n${'1\n'.repeat(5000)}`, ',', null)

    expect(fitsTable(table)).toBe(false)
    expect(table.rows[0]).toHaveLength(1)
  })
})
