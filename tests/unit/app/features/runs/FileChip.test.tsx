import { act, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { coreEvent } from '@app/core/events'
import type { Attachment, Event } from '@app/core/generated'
import { FileChip } from '@app/features/runs'
import { renderWithStore } from '../../../renderWithStore'

const notes: Attachment = {
  id: 'a1',
  kind: 'text',
  mime: 'text/markdown',
  name: 'notes.md',
  size: 2048,
  tokens: 5000
}

const indexing = (done: number): Event =>
  ({
    type: 'attachment.indexing',
    stream: 'system',
    v: 1,
    time: 0,
    data: { id: 'a1', done, total: 40 }
  }) as Event

describe('FileChip', () => {
  it.each([
    ['searched', true],
    ['not searched', false]
  ])('shows how far indexing is, then the note of a %s file', (_name, searched) => {
    const { store } = renderWithStore(
      <FileChip name="notes.md" status="done" attachment={notes} searched={searched} />
    )

    act(() => {
      store.dispatch(coreEvent(indexing(16)))
    })
    expect(screen.getByText('Indexing 40%')).toBeInTheDocument()

    act(() => {
      store.dispatch(coreEvent(indexing(40)))
    })
    expect(screen.queryByText(/Indexing/)).toBeNull()
    expect(screen.queryByText('Searched, not sent whole') !== null).toBe(searched)
  })

  it('never notes an image', () => {
    const { store } = renderWithStore(
      <FileChip name="photo.png" status="done" attachment={{ ...notes, kind: 'image' }} searched />
    )

    act(() => {
      store.dispatch(coreEvent(indexing(16)))
    })

    expect(screen.queryByText(/Indexing|Searched/)).toBeNull()
  })
})
