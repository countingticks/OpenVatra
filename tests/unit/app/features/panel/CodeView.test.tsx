import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeView } from '@app/features/panel/CodeView'

/** Draws the file at the passage. */
function show(name: string, text: string, passage?: string): HTMLElement {
  const place = passage === undefined ? null : { at: text.indexOf(passage), len: passage.length }
  render(
    <div role="tabpanel">
      <CodeView name={name} text={text} place={place} asked={1} />
    </div>
  )
  return screen.getByRole('tabpanel')
}

const code = (): HTMLElement => screen.getByRole('code')

describe('a file of code', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['with a last line end', 'a = 1\n\nb = 2\n'],
    ['without a last line end', 'a = 1\n\nb = 2']
  ])('%s has a number per line, which screen readers skip', (_name, text) => {
    const view = show('main.py', text)

    expect(code().textContent).toBe(text)
    expect(view.querySelector('[aria-hidden="true"]')?.textContent).toBe('1\n2\n3')
  })

  it('has colours, and scrolls to the passage and sideways to the start', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    const scrolledTo = vi.spyOn(Element.prototype, 'scrollLeft', 'set')

    const view = show('main.py', 'def area(r):\n    return r', 'return r')

    expect(view.querySelector('.hljs-keyword')).toHaveTextContent('def')
    expect(Array.from(view.querySelectorAll('[data-place]'), (part) => part.textContent).join('')).toBe(
      'return r'
    )
    expect(view.scrollTop).toBe(800)
    expect(scrolledTo).toHaveBeenCalledWith(0)
  })

  it('shows an .html file with a script as text', () => {
    const text = '<h1>Hi</h1>\n<script>alert(1)</script>\n<img src=x onerror="alert(1)">'

    const view = show('page.html', text)

    expect(code().textContent).toBe(text)
    expect(view.querySelector('script, img, h1')).toBeNull()
  })
})
