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
  it('shows how far indexing is, and nothing once it ends', () => {
    const { store } = renderWithStore(<FileChip name="notes.md" status="done" attachment={notes} />)

    act(() => {
      store.dispatch(coreEvent(indexing(16)))
    })
    expect(screen.getByText('Indexing 40%')).toBeInTheDocument()

    act(() => {
      store.dispatch(coreEvent(indexing(40)))
    })
    expect(screen.queryByText(/Indexing/)).toBeNull()
  })

  it('shows the note it is given, and how far indexing is instead of it when there are both', () => {
    const { store } = renderWithStore(
      <FileChip name="notes.md" status="done" attachment={notes} note="Page 1 of 3" />
    )
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()

    act(() => {
      store.dispatch(coreEvent(indexing(16)))
    })

    expect(screen.getByText('Indexing 40%')).toBeInTheDocument()
    expect(screen.queryByText('Page 1 of 3')).toBeNull()
  })

  it('never notes an image', () => {
    const { store } = renderWithStore(
      <FileChip name="photo.png" status="done" attachment={{ ...notes, kind: 'image' }} />
    )

    act(() => {
      store.dispatch(coreEvent(indexing(16)))
    })

    expect(screen.queryByText(/Indexing/)).toBeNull()
  })
})
