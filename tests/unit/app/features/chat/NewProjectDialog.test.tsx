import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ChatList, NewProjectDialog } from '@app/features/chat'
import { renderWithStore } from '../../../renderWithStore'

// The dialog's own reports of the end of its fades, given by the test: which comes first is a matter of milliseconds.
const reports = vi.hoisted((): { complete?: (open: boolean) => void } => ({}))
vi.mock('@app/ui/dialog', async (original) => ({
  ...(await original<typeof import('@app/ui/dialog')>()),
  Dialog: (props: {
    open: boolean
    children: React.ReactNode
    onOpenChangeComplete(open: boolean): void
  }) => {
    if (!props.open) return null
    reports.complete = props.onOpenChangeComplete
    return props.children
  },
  DialogContent: ({ children }: { children: React.ReactNode }) => children,
  DialogTitle: ({ children }: { children: React.ReactNode }) => children,
  DialogClose: () => null
}))

it('opens the project that core made before the dialog had finished opening', async () => {
  const onOpenChange = vi.fn()
  const onCreated = vi.fn()
  const { coreHttp } = renderWithStore(
    <>
      <NewProjectDialog open onOpenChange={onOpenChange} onCreated={onCreated} />
      <ChatList />
    </>
  )
  // Core answers from here on.
  await screen.findByText('No chats yet')
  const project = { id: 'p9', name: 'Taxes' }
  coreHttp.respond('POST', '/api/projects', () => ({ status: 201, body: { seq: 1, project } }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Taxes' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))

  act(() => reports.complete?.(true))
  act(() => reports.complete?.(false))

  await waitFor(() => expect(onCreated).toHaveBeenCalledExactlyOnceWith(project))
})
