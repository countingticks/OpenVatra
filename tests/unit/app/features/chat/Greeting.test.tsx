import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem } from '@app/core/generated'
import { coreApi } from '@app/core/coreApi'
import { Greeting } from '@app/features/chat/Greeting'
import { renderWithStore } from '../../../renderWithStore'

const noChats = ['Welcome to the hearth', 'Pull up a chair']
const key = 'chat.greeting'

const chatItem = (updatedAt: number): ChatItem => ({
  id: 'c1',
  title: 'Trip',
  titleSource: 'auto',
  model: 'tiny',
  createdAt: 0,
  updatedAt,
  activeRun: null
})

describe('Greeting', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('greets a first chat with one of the two lines, and keeps it for next time', async () => {
    const { platform } = renderWithStore(<Greeting />)

    const heading = await screen.findByRole('heading', { level: 1 })

    expect(noChats).toContain(heading.textContent)
    expect(platform.storage.values.get(key)).toBe(heading.textContent)
  })

  it('shows the other line when the last one was shown before', async () => {
    renderWithStore(<Greeting />, {}, { storage: { [key]: 'Welcome to the hearth' } })

    expect(await screen.findByRole('heading', { level: 1, name: 'Pull up a chair' })).toBeInTheDocument()
  })

  it('shows nothing while the list is on its way, then an hour line 2 s later without it', () => {
    // Wednesday 2026-12-16, 10:00: no special day applies.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(2026, 11, 16, 10, 0) })
    renderWithStore(<Greeting />, {}, { coreState: { status: 'starting' } })
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(['Good morning', "What's on today?", 'Coffee first?']).toContain(
      screen.getByRole('heading', { level: 1 }).textContent
    )
  })

  it('keeps its line when the chat list changes later', async () => {
    const { coreHttp, store } = renderWithStore(<Greeting />)
    const first = (await screen.findByRole('heading', { level: 1 })).textContent

    coreHttp.answer('/api/chats', { seq: 1, chats: [chatItem(Date.now())] })
    await act(async () => {
      await store.dispatch(coreApi.endpoints.listChats.initiate({}, { forceRefetch: true }))
    })
    await waitFor(() =>
      expect(coreApi.endpoints.listChats.select({})(store.getState()).data?.chats).toHaveLength(1)
    )

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(first)
  })
})
