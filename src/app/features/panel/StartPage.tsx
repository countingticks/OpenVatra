import { memo } from 'react'
import { flushSync } from 'react-dom'
import { FileText } from 'lucide-react'
import type { Attachment } from '@app/core/generated'
import { chatFiles, useRunView } from '@app/features/runs'
import { useAppDispatch } from '@app/store/hooks'
import { focusContent } from './panelFocus'
import { fileShown, newChatKey, panelFile } from './panelSlice'

/** What a new tab shows: the chat's text files, to open one. */
export const StartPage = memo(function StartPage({ chat }: { chat: string }): React.JSX.Element | null {
  const dispatch = useAppDispatch()
  const { view } = useRunView(chat === newChatKey ? undefined : chat)
  const files = chatFiles(view?.entries ?? []).filter((file) => file.kind === 'text')
  if (files.length === 0) return null

  const open = (file: Attachment): void => {
    flushSync(() => dispatch(fileShown({ chat, file: panelFile(file), place: null })))
    // The button that had it is gone.
    focusContent()
  }

  return (
    <div className="mx-auto flex max-w-[340px] flex-col gap-0.5 pt-12">
      <h2 className="mt-[18px] mb-1 ml-2.5 text-xs font-medium text-muted-foreground">In this chat</h2>
      {files.map((file) => (
        <button
          key={file.id}
          type="button"
          onClick={() => open(file)}
          className="flex h-[34px] min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left outline-hidden hover:bg-accent focus-visible:bg-focus-fill"
        >
          <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span title={file.name} className="truncate">
            {file.name}
          </span>
        </button>
      ))}
    </div>
  )
})
