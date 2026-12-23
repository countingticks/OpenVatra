/** A field of the file. */
export interface CsvCell {
  text: string
  /** Its place in the file's text, quotes included. */
  from: number
  to: number
}

export interface CsvTable {
  header: CsvCell[]
  rows: CsvCell[][]
  /** The number of rows[0] in the file, from 1. */
  first: number
  /** All rows of the file, the header not counted. */
  total: number
}

export const maxRows = 5000

/**
 * The most cells drawn as a table. A small file can ask for far more: one long line makes every short one as wide.
 */
const maxCells = 500_000

/** In this order when equally frequent. */
const separators = [',', ';', '\t', '|']

const isLineEnd = (char: string): boolean => char === '\n' || char === '\r'

/** The quote that closes the one at `from`, or -1. */
function closingQuote(text: string, from: number): number {
  let at = text.indexOf('"', from + 1)
  while (at !== -1 && text[at + 1] === '"') at = text.indexOf('"', at + 2)
  return at
}

/** Where the quoted part of a field that starts at `from` ends: after its closing quote, or at the text's end. */
function quotedEnd(text: string, from: number): number {
  const quote = closingQuote(text, from)
  return quote === -1 ? text.length : quote + 1
}

/** Where the field that starts at `from` ends: at a separator, a line end or the text's end. */
function fieldEnd(text: string, separator: string, from: number): number {
  let at = text[from] === '"' ? quotedEnd(text, from) : from
  while (at < text.length && text[at] !== separator && !isLineEnd(text[at])) at++
  return at
}

/** The place after the line end at `at`. */
const afterLineEnd = (text: string, at: number): number =>
  text[at] === '\r' && text[at + 1] === '\n' ? at + 2 : at + 1

/** The place after the record that starts at `from`; `onField` gets each of its fields. */
function readRecord(
  text: string,
  separator: string,
  from: number,
  onField?: (from: number, to: number) => void
): number {
  for (let at = from; ;) {
    const end = fieldEnd(text, separator, at)
    onField?.(at, end)
    if (end === text.length) return end
    if (text[end] !== separator) return afterLineEnd(text, end)
    at = end + 1
  }
}

function cellOf(text: string, from: number, to: number): CsvCell {
  if (text[from] !== '"') return { text: text.slice(from, to), from, to }
  const quote = closingQuote(text, from)
  const inside = text.slice(from + 1, quote === -1 ? to : quote).replaceAll('""', '"')
  // What stands between the closing quote and the separator is kept, though no program should write it.
  return { text: quote === -1 ? inside : inside + text.slice(quote + 1, to), from, to }
}

/** The number of cells the widest row has. */
function widthOf({ header, rows }: Pick<CsvTable, 'header' | 'rows'>): number {
  return rows.reduce((widest, row) => Math.max(widest, row.length), header.length)
}

/** Whether the table is small enough to draw. */
export function fitsTable(table: CsvTable): boolean {
  return widthOf(table) * (table.rows.length + 1) <= maxCells
}

/**
 * The file as a table of at most maxRows rows: the first ones, or those around the row that holds the place `around`.
 * Shorter rows get empty cells, unless the table is too large to draw anyway (fitsTable).
 */
export function readCsv(text: string, separator: string, around: number | null): CsvTable {
  let cells = 0
  const readRow = (from: number): { row: CsvCell[]; next: number } => {
    const row: CsvCell[] = []
    const next = readRecord(text, separator, from, (start, end) => {
      if (cells > maxCells) return
      cells++
      row.push(cellOf(text, start, end))
    })
    return { row, next }
  }
  if (text === '') return { header: [], rows: [], first: 1, total: 0 }
  const { row: header, next: body } = readRow(0)

  let total = 0
  let aroundRow = 0
  // Where the row that starts the shown ones may be: each row's start, a window's worth back from the last one read.
  for (let at = body; at < text.length; total++) {
    if (around !== null && around >= at) aroundRow = total
    at = readRecord(text, separator, at)
  }
  const start =
    aroundRow < maxRows ? 0 : Math.max(0, Math.min(aroundRow - Math.floor(maxRows / 2), total - maxRows))

  let at = body
  for (let skipped = 0; skipped < start; skipped++) at = readRecord(text, separator, at)
  const rows: CsvCell[][] = []
  while (at < text.length && rows.length < maxRows) {
    const { row, next } = readRow(at)
    rows.push(row)
    at = next
  }

  const table: CsvTable = { header, rows, first: start + 1, total }
  if (fitsTable(table)) {
    const width = widthOf(table)
    for (const row of [header, ...rows]) {
      const end = row.at(-1)?.to ?? 0
      while (row.length < width) row.push({ text: '', from: end, to: end })
    }
  }
  return table
}

/** What separates the fields: a tab in a .tsv, else the candidate found most often in the first record. */
export function separatorOf(name: string, text: string): string {
  if (name.toLowerCase().endsWith('.tsv')) return '\t'
  const counts = new Map(separators.map((separator) => [separator, 0]))
  let fieldStart = true
  for (let at = 0; at < text.length && !isLineEnd(text[at]);) {
    if (fieldStart && text[at] === '"') {
      at = quotedEnd(text, at)
      fieldStart = false
      continue
    }
    const count = counts.get(text[at])
    fieldStart = count !== undefined
    if (count !== undefined) counts.set(text[at], count + 1)
    at++
  }
  return separators.reduce((best, separator) =>
    (counts.get(separator) ?? 0) > (counts.get(best) ?? 0) ? separator : best
  )
}
