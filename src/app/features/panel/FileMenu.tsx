import { Fragment } from 'react'
import { Minus, MoreHorizontal, Plus, type LucideIcon } from 'lucide-react'
import type { Source } from '@app/core/generated'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppDispatch } from '@app/store/hooks'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@app/ui/dropdown-menu'
import { Hint } from '@app/ui/Hint'
import { opensInOwnApp } from '@shared/fileTypes'
import { zoomed, zoomSteps, type PanelTab } from './panelSlice'
import { openFileMessage, useOpenFile } from './useOpenFile'

function ZoomButton({
  label,
  icon: Icon,
  disabled,
  onClick
}: {
  label: string
  icon: LucideIcon
  disabled: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <DropdownMenuItem
      aria-label={label}
      // Not `disabled`: at the last step the pointer and the focus stay on it.
      aria-disabled={disabled}
      closeOnClick={false}
      onClick={() => {
        if (!disabled) onClick()
      }}
      className="size-7 justify-center p-0 aria-disabled:opacity-50"
    >
      <Icon aria-hidden className="text-muted-foreground" />
    </DropdownMenuItem>
  )
}

interface MenuAction {
  label: string
  act(): Promise<void> | void
  message?(error: unknown): string
}

/** What can be done with a tab's file. */
export function FileMenu({
  chat,
  tab,
  id,
  source,
  onOpen,
  run
}: {
  chat: string
  tab: PanelTab
  /** The file's id. */
  id: string
  /** Where core says the file is; undefined while it isn't known. */
  source: Source | undefined
  /** The file may have moved since the last look. */
  onOpen(): void
  /** Does what was chosen; a rejection is the caller's to show, in the words of `message` if it is given. */
  run(action: MenuAction['act'], message?: MenuAction['message']): void
}): React.JSX.Element {
  const { files } = usePlatform()
  const dispatch = useAppDispatch()
  const openFile = useOpenFile(chat)
  const path = source?.path ?? ''
  const here = files !== undefined && source?.state === 'ok'
  const zoomBy = (by: number): void =>
    run(() => void dispatch(zoomed({ chat, key: tab.key, zoom: tab.zoom + by })))

  const groups = [
    [
      path !== '' && {
        label: 'Copy path',
        act: () =>
          navigator.clipboard
            .writeText(path)
            .catch((error: unknown) => console.error('Could not copy', error))
      },
      openFile && { label: 'Open file…', act: openFile, message: openFileMessage }
    ],
    [
      here && opensInOwnApp(path) && { label: 'Open in its own app', act: () => files.openInOwnApp(id) },
      here && { label: 'Show in folder', act: () => files.showInFolder(id) }
    ]
  ]
    .map((group): MenuAction[] => group.filter((item) => item !== false && item !== undefined))
    .filter((group) => group.length > 0)

  return (
    // Not modal, like the message box's menu: a click on another button works at once.
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) onOpen()
      }}
    >
      <Hint label="More" side="bottom">
        <DropdownMenuTrigger
          aria-label="More"
          className="grid size-7 shrink-0 place-items-center rounded-lg outline-hidden hover:bg-foreground/10 focus-visible:bg-focus-fill data-popup-open:bg-foreground/10"
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-56">
        {groups.map((group) => (
          <Fragment key={group[0].label}>
            {group.map(({ label, act, message }) => (
              <DropdownMenuItem key={label} className="h-7" onClick={() => run(act, message)}>
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </Fragment>
        ))}
        <DropdownMenuGroup aria-label="Zoom" className="flex h-7 items-center pl-1.5 text-sm">
          <span className="mr-auto">Zoom</span>
          <ZoomButton
            label="Zoom out"
            icon={Minus}
            disabled={tab.zoom <= zoomSteps.min}
            onClick={() => zoomBy(-zoomSteps.by)}
          />
          <span role="status" className="min-w-10 text-center text-muted-foreground tabular-nums">
            {Math.round(tab.zoom * 100)}%
          </span>
          <ZoomButton
            label="Zoom in"
            icon={Plus}
            disabled={tab.zoom >= zoomSteps.max}
            onClick={() => zoomBy(zoomSteps.by)}
          />
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
