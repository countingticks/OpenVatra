import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResizeEdge } from '@app/ui/ResizeEdge'

interface Shown {
  onResize: ReturnType<typeof vi.fn>
  onDragging: ReturnType<typeof vi.fn>
  onReset: ReturnType<typeof vi.fn>
  edge: HTMLElement
  unmount(): void
}

function show(side: 'left' | 'right', value: number, min: number, max: number): Shown {
  const onResize = vi.fn()
  const onDragging = vi.fn()
  const onReset = vi.fn()
  const { unmount } = render(
    <ResizeEdge
      label="Resize"
      side={side}
      value={value}
      min={min}
      max={max}
      onResize={onResize}
      onDragging={onDragging}
      onReset={onReset}
    />
  )
  const edge = screen.getByRole('separator', { name: 'Resize' })
  // jsdom has no pointer capture.
  edge.setPointerCapture = () => undefined
  return { onResize, onDragging, onReset, edge, unmount }
}

const press = (edge: HTMLElement, x: number): void => {
  fireEvent.pointerDown(edge, { button: 0, pointerId: 1, clientX: x })
}
const move = (edge: HTMLElement, x: number): void => {
  fireEvent.pointerMove(edge, { pointerId: 1, clientX: x })
}
const release = (edge: HTMLElement): void => {
  fireEvent.lostPointerCapture(edge, { pointerId: 1 })
}

describe('ResizeEdge', () => {
  it('on the right side widens to the right, within its limits, and stops with the release', () => {
    const { edge, onResize } = show('right', 224, 200, 400)

    press(edge, 224)
    move(edge, 264)
    expect(onResize).toHaveBeenLastCalledWith(264)
    move(edge, 900)
    expect(onResize).toHaveBeenLastCalledWith(400)
    move(edge, -50)
    expect(onResize).toHaveBeenLastCalledWith(200)

    release(edge)
    onResize.mockClear()
    move(edge, 300)
    expect(onResize).not.toHaveBeenCalled()
  })

  it.each([
    ['ArrowRight', 240],
    ['ArrowLeft', 208]
  ])('on the right side %s gives %i', (key, width) => {
    const { edge, onResize } = show('right', 224, 200, 400)

    fireEvent.keyDown(edge, { key })

    expect(onResize).toHaveBeenCalledExactlyOnceWith(width)
  })

  it('says nothing while the width stays the one it has', () => {
    const { edge, onResize } = show('right', 300, 200, 300)

    press(edge, 300)
    move(edge, 300)
    move(edge, 340)
    release(edge)
    fireEvent.keyDown(edge, { key: 'ArrowRight' })

    expect(onResize).not.toHaveBeenCalled()
  })

  it.each(['ArrowRight', 'ArrowLeft'])('leaves %s with Ctrl alone', (key) => {
    const { edge, onResize } = show('right', 224, 200, 400)

    fireEvent.keyDown(edge, { key, ctrlKey: true })

    expect(onResize).not.toHaveBeenCalled()
  })

  it('on the left side widens to the left', () => {
    const { edge, onResize } = show('left', 488, 360, 576)

    fireEvent.keyDown(edge, { key: 'ArrowLeft' })
    expect(onResize).toHaveBeenLastCalledWith(504)
    press(edge, 500)
    move(edge, 520)
    expect(onResize).toHaveBeenLastCalledWith(468)
  })

  it('says it is being dragged from the press to the release', () => {
    const { edge, onDragging } = show('right', 224, 200, 400)

    press(edge, 224)
    expect(onDragging.mock.calls).toEqual([[true]])

    release(edge)
    expect(onDragging.mock.calls).toEqual([[true], [false]])
  })

  it('is over when the edge goes while it is held', () => {
    const { edge, onDragging, unmount } = show('right', 224, 200, 400)
    press(edge, 224)

    unmount()

    expect(onDragging.mock.calls).toEqual([[true], [false]])
  })

  it('resets once with a double-click', () => {
    const { edge, onReset } = show('right', 300, 200, 400)

    fireEvent.doubleClick(edge)

    expect(onReset).toHaveBeenCalledOnce()
  })
})
