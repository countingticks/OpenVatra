import { memo, useState } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, type LucideIcon } from 'lucide-react'
import { attachmentsApi } from '@app/core/attachments'
import { useGetSourceQuery } from '@app/core/generated'
import { useAppDispatch } from '@app/store/hooks'
import { Hint } from '@app/ui/Hint'
import { FileMenu } from './FileMenu'
import { reloaded, stepped, type PanelFile, type PanelTab } from './panelSlice'

function ToolButton({
  label,
  icon: Icon,
  disabled,
  onClick
}: {
  label: string
  icon: LucideIcon
  disabled?: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <Hint label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        // Not `disabled`: the focus would be lost when the last step is reached.
        aria-disabled={disabled}
        onClick={() => {
          if (!disabled) onClick()
        }}
        className="grid size-7 shrink-0 place-items-center rounded-lg outline-hidden hover:bg-foreground/10 focus-visible:bg-focus-fill aria-disabled:opacity-50"
      >
        <Icon aria-hidden className="size-4" />
      </button>
    </Hint>
  )
}

/** The row under the tabs for a file: the places it was opened at, reading it again, and where it is. */
export const Toolbar = memo(function Toolbar({
  chat,
  tab,
  file
}: {
  chat: string
  tab: PanelTab
  file: PanelFile
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  // The file may have moved since the last look.
  const {
    currentData: source,
    isError,
    refetch
  } = useGetSourceQuery({ id: file.id }, { refetchOnMountOrArgChange: true })
  const address = (!isError && source?.path) || file.name
  /** What the tab had been asked for when an action failed: another step ends the message. */
  const [failure, setFailure] = useState<{ asked: number; message: string } | null>(null)

  const run = (action: () => Promise<void> | void, message?: (error: unknown) => string): void => {
    setFailure(null)
    Promise.resolve(action()).catch((error: unknown) => {
      console.error('Could not open the file', error)
      setFailure({ asked: tab.asked, message: message?.(error) ?? "Couldn't open this file." })
      // It may just have moved.
      void refetch()
    })
  }

  const reload = (): void => {
    setFailure(null)
    void refetch()
    dispatch(reloaded({ chat, key: tab.key }))
    // The model read no text of it.
    if (file.opened) return
    void dispatch(
      attachmentsApi.endpoints.attachmentText.initiate(
        { id: file.id },
        { subscribe: false, forceRefetch: true }
      )
    )
  }

  return (
    <>
      <div
        role="toolbar"
        aria-label={file.name}
        className="flex h-[38px] shrink-0 items-center gap-0.5 border-b px-2"
      >
        <ToolButton
          label="Back"
          icon={ArrowLeft}
          disabled={tab.step === 0}
          onClick={() => dispatch(stepped({ chat, by: -1 }))}
        />
        <ToolButton
          label="Forward"
          icon={ArrowRight}
          disabled={tab.step >= tab.steps.length - 1}
          onClick={() => dispatch(stepped({ chat, by: 1 }))}
        />
        <ToolButton label="Reload" icon={RotateCw} onClick={reload} />
        <input
          readOnly
          aria-label="Address"
          spellCheck={false}
          value={address}
          title={address}
          onFocus={(event) => event.currentTarget.select()}
          onClick={({ currentTarget }) => {
            // The click cleared what the focus selected; a part chosen by dragging stays.
            if (currentTarget.selectionStart === currentTarget.selectionEnd) currentTarget.select()
          }}
          className="mx-1 h-7 min-w-0 flex-1 rounded-lg border border-transparent bg-muted px-2.5 text-center text-[13px] text-ellipsis outline-hidden focus:border-muted-foreground focus:bg-background focus:text-left"
        />
        <FileMenu
          chat={chat}
          tab={tab}
          id={file.id}
          source={isError ? undefined : source}
          onOpen={() => void refetch()}
          run={run}
        />
      </div>
      {failure?.asked === tab.asked && (
        <p role="alert" className="border-b px-4 py-1.5 text-[13px] text-destructive select-text">
          {failure.message}
        </p>
      )}
    </>
  )
})
