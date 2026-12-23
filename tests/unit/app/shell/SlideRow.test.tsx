import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SlideRow } from '@app/shell/SlideRow'

interface Glide {
  part: string
  from: string
  cancel: ReturnType<typeof vi.fn>
}

describe('SlideRow', () => {
  /** jsdom has no layout: where each part is, by its id. */
  let at: Record<string, { left: number; right: number }>
  let glides: Glide[]

  beforeEach(() => {
    at = { chat: { left: 224, right: 1400 }, title: { left: 244, right: 300 } }
    glides = []
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return at[this.id] as DOMRect
    })
    Element.prototype.animate = function (this: Element, frames) {
      const cancel = vi.fn()
      glides.push({ part: this.id, from: String((frames as Keyframe[])[0].transform), cancel })
      return { cancel } as unknown as Animation
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(Element.prototype, 'animate')
  })

  interface Shown {
    place?: string
    page?: string
    still?: boolean
  }
  /** `lay` is the layout that comes with the change. */
  const row = (
    { place = 'open', page = 'c1', still = false }: Shown,
    lay?: () => void
  ): React.JSX.Element => (
    <SlideRow place={place} page={page} still={still}>
      <div id="chat" data-slide="center" ref={() => lay?.()}>
        <h1 id="title" data-slide="left">
          Tower
        </h1>
      </div>
    </SlideRow>
  )
  const closeSidebar = (): void => {
    at = { chat: { left: 0, right: 1400 }, title: { left: 150, right: 206 } }
  }
  const moves = (): string[][] => glides.map(({ part, from }) => [part, from])

  it('glides each part from where it was; one inside another only by what is left', () => {
    const { rerender } = render(row({}))

    rerender(row({ place: 'closed' }, closeSidebar))

    // The middle went from 812 to 700. The title went from 244 to 150, which is 94, and is carried 112.
    expect(moves()).toEqual([
      ['chat', 'translateX(112px)'],
      ['title', 'translateX(-18px)']
    ])
  })

  it('goes on from where things are when it changes halfway', () => {
    const { rerender } = render(row({}))
    rerender(row({ place: 'closed' }, closeSidebar))
    at = { chat: { left: 50, right: 1450 }, title: { left: 190, right: 246 } }

    rerender(
      row({ place: 'open' }, () => {
        at = { chat: { left: 224, right: 1400 }, title: { left: 244, right: 300 } }
      })
    )

    expect(glides[0].cancel).toHaveBeenCalled()
    expect(moves().slice(2)).toEqual([
      ['chat', 'translateX(-62px)'],
      ['title', 'translateX(8px)']
    ])
  })

  it.each([
    ['another chat or tab', { place: 'closed', page: 'c2' }],
    ['motion off', { place: 'closed', still: true }],
    ['any other render', {}]
  ])('jumps with %s', (_name, next) => {
    const { rerender } = render(row({}))

    rerender(row(next, closeSidebar))

    expect(glides).toEqual([])
  })
})
