import { Component, createRef } from 'react'

/** As long as the sidebar's and the side panel's slides in styles/globals.css, with the same easing (--panel-ease). */
const slide: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }

interface SlideRowProps {
  /** Its parts glide to their new places when this changes, */
  place: string
  /** unless this changes too: another chat or tab is simply there. */
  page: string
  /** Motion is off. */
  still: boolean
  className?: string
  children: React.ReactNode
}

type Places = Map<HTMLElement, number>

/**
 * The row of the chat and the side panel. When the sidebar or the panel comes or goes, the text is laid out once at its
 * final width, and what is marked `data-slide` glides there with a transform. Easing the widths instead would wrap the
 * whole conversation again on every frame, which froze the slide.
 *
 * `data-slide="center"` keeps its middle in motion, "left" its left side (inside a centered one, too).
 */
export class SlideRow extends Component<SlideRowProps> {
  private readonly row = createRef<HTMLDivElement>()
  private readonly running = new Map<HTMLElement, Animation>()

  private places(): Places {
    const parts = this.row.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? []
    return new Map(
      Array.from(parts, (part) => {
        const { left, right } = part.getBoundingClientRect()
        return [part, part.dataset.slide === 'left' ? left : (left + right) / 2]
      })
    )
  }

  // A class for this: the last moment to see where things are, also halfway through a glide. A hook has none.
  getSnapshotBeforeUpdate(before: SlideRowProps): Places | null {
    const { place, page, still } = this.props
    return !still && before.page === page && before.place !== place ? this.places() : null
  }

  componentDidUpdate(before: SlideRowProps, _state: unknown, from: Places | null): void {
    if (from === null) {
      if (before.page !== this.props.page || this.props.still) this.stop()
      return
    }
    this.stop()
    const moves: Places = new Map()
    for (const [part, to] of this.places()) {
      const was = from.get(part)
      if (was !== undefined) moves.set(part, was - to)
    }
    for (const [part, move] of moves) {
      // One inside another is carried by it already.
      const around = part.parentElement?.closest<HTMLElement>('[data-slide]')
      const own = move - ((around && moves.get(around)) ?? 0)
      // Optional: jsdom can't animate.
      if (Math.abs(own) < 0.5 || !part.animate) continue
      const glide = part.animate([{ transform: `translateX(${own}px)` }, { transform: 'none' }], slide)
      glide.onfinish = () => this.running.delete(part)
      this.running.set(part, glide)
    }
  }

  componentWillUnmount(): void {
    this.stop()
  }

  private stop(): void {
    for (const glide of this.running.values()) glide.cancel()
    this.running.clear()
  }

  render(): React.ReactNode {
    return (
      <div ref={this.row} className={this.props.className}>
        {this.props.children}
      </div>
    )
  }
}
