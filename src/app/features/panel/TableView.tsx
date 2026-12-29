import { useMemo, useRef } from 'react'
import { fitsTable, readCsv, separatorOf, type CsvCell, type CsvTable } from './csv'
import { TextView } from './TextView'
import { stretchOf, usePlaceInView, type FileViewProps } from './usePlaceInView'

/** A column is as wide as its longest line, within these, in digits. */
const narrowest = 4
const widest = 40

const lineHeight = 20
/** Above and below a row's text, with its line. */
const rowPadding = 13

/** How many digits wide each column is. */
function columnWidths({ header, rows }: CsvTable): number[] {
  const widths = header.map(() => narrowest)
  for (const row of [header, ...rows]) {
    row.forEach(({ text }, column) => {
      if (widths[column] === widest) return
      for (const line of text.split('\n', 20)) widths[column] = Math.max(widths[column], line.length)
      widths[column] = Math.min(widths[column], widest)
    })
  }
  return widths
}

/** About how high a row is: what the scroll bar counts with until its group is laid out. */
function guessedHeight(row: readonly CsvCell[]): number {
  const lines = row.map(({ text }) =>
    text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / widest)), 0)
  )
  return lines.reduce((most, count) => Math.max(most, count), 1) * lineHeight + rowPadding
}

/**
 * Rows are skipped by the group: checking thousands of them one by one takes most of each frame while the panel's edge is
 * dragged.
 */
const groupSize = 50

function grouped(rows: CsvCell[][]): CsvCell[][][] {
  return Array.from({ length: Math.ceil(rows.length / groupSize) }, (_, index) =>
    rows.slice(index * groupSize, (index + 1) * groupSize)
  )
}

const cellClass = 'px-3 py-1.5 text-left font-normal wrap-anywhere whitespace-pre-wrap'
// A grid, not a table's own layout, which can't skip the rows out of view.
const rowClass = 'grid grid-cols-(--columns) border-b'

function Table({ table, text, place, asked, zoom }: FileViewProps & { table: CsvTable }): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  usePlaceInView(root, place, asked, zoom)

  // Kept: up to 5,000 rows, which asking for the place again doesn't change.
  const drawn = useMemo(() => {
    const passage = stretchOf(text, place)
    const shown = (cell: CsvCell): React.ReactNode =>
      passage && cell.from < passage.to && cell.to > passage.from && cell.text !== '' ? (
        <span data-place="">{cell.text}</span>
      ) : (
        cell.text
      )
    const columns = columnWidths(table)
      .map((width) => `calc(${width + 1}ch + 24px)`)
      .join(' ')
    return (
      <table
        style={{ '--columns': columns } as React.CSSProperties}
        className="block w-max min-w-full text-[13px] leading-5"
      >
        <thead className="sticky top-0 z-[1] block bg-background">
          <tr className={rowClass}>
            {table.header.map((cell, column) => (
              <th key={column} scope="col" className={`${cellClass} font-semibold`}>
                {shown(cell)}
              </th>
            ))}
          </tr>
        </thead>
        {grouped(table.rows).map((rows, group) => (
          <tbody
            key={group}
            style={{
              containIntrinsicBlockSize: `auto ${rows.reduce((sum, row) => sum + guessedHeight(row), 0)}px`
            }}
            className="block [content-visibility:auto]"
          >
            {rows.map((row, index) => (
              <tr key={index} className={rowClass}>
                {row.map((cell, column) => (
                  <td key={column} className={cellClass}>
                    {shown(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    )
  }, [table, text, place])

  const { first, rows, total } = table
  const number = (value: number): string => value.toLocaleString('en-US')
  return (
    <div ref={root} className="w-max min-w-full select-text">
      {rows.length < total && (
        <p className="sticky left-0 w-fit p-1.5 pb-3 text-[13px] text-muted-foreground">
          Showing rows {number(first)}–{number(first + rows.length - 1)} of {number(total)}.
        </p>
      )}
      {drawn}
    </div>
  )
}

/** A CSV or TSV file as a table, at the first cell the passage touches. */
export function TableView({ name, ...props }: FileViewProps & { name: string }): React.JSX.Element {
  const { text, place } = props
  const around = place?.at ?? null
  const table = useMemo(() => readCsv(text, separatorOf(name, text), around), [text, name, around])
  return fitsTable(table) ? <Table {...props} table={table} /> : <TextView {...props} />
}
