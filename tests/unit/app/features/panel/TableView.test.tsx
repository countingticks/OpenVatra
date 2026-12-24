import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TableView } from '@app/features/panel/TableView'

/** Draws the file at the passage. */
function show(text: string, passage?: string): HTMLElement {
  const place = passage === undefined ? null : { at: text.indexOf(passage), len: passage.length }
  render(
    <div role="tabpanel">
      <TableView name="a.csv" text={text} place={place} asked={1} />
    </div>
  )
  return screen.getByRole('tabpanel')
}

const placed = (): (string | null)[] =>
  Array.from(document.querySelectorAll('[data-place]'), (part) => part.textContent)
const cells = (): (string | null)[] => screen.getAllByRole('cell').map((cell) => cell.textContent)

describe('a CSV file', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is a table with the first record as its header', () => {
    show('Month;Bags\nJanuary;"14; or so"\nFebruary;12\n')

    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Month', 'Bags'])
    expect(cells()).toEqual(['January', '14; or so', 'February', '12'])
    expect(screen.queryByText(/Showing rows/)).toBeNull()
  })

  it('says which rows it shows when some are left out', () => {
    const line = (count: number): string =>
      ['n', ...Array.from({ length: count }, (_, i) => i + 1)].join('\n')

    const view = show(line(5003), '5002')

    expect(view).toHaveTextContent('Showing rows 4–5,003 of 5,003.')
    expect(placed()).toEqual(['5002'])
  }, 20_000)

  it('scrolls to the first cell the passage touches, and marks none', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)

    const view = show('Month,Bags,Note\nJanuary,14,"so ""many"""\nFebruary,12,few', '4,"so ""many"""\nFeb')

    expect(placed()).toEqual(['14', 'so "many"', 'February'])
    expect(document.querySelector('mark')).toBeNull()
    expect(view.scrollTop).toBe(800)
  })

  it('shows markup in a cell as text', () => {
    const view = show('a,b\n<img src=x onerror=alert(1)>,<script>alert(1)</script>')

    expect(cells()).toEqual(['<img src=x onerror=alert(1)>', '<script>alert(1)</script>'])
    expect(view.querySelector('img, script')).toBeNull()
  })

  it('is plain text when it would have millions of cells', () => {
    const text = `${','.repeat(10_000)}\n${'1\n'.repeat(5000)}`

    // Compared here, as a failure would print both texts.
    expect(show(text).textContent === text).toBe(true)
    expect(screen.queryByRole('table')).toBeNull()
  })
})
