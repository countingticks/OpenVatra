import { Fragment } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { usePlatform } from '@app/platform/usePlatform'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@app/ui/dropdown-menu'
import { Hint } from '@app/ui/Hint'
import type { PanelPage, PanelTab } from './panelSlice'
import { openFileMessage, useOpenFile } from './useOpenFile'

interface MenuAction {
  label: string
  act(): Promise<void> | void
  message?(error: unknown): string
}

/** What can be done with a tab's web page. */
export function PageMenu({
  chat,
  tab,
  page,
  run
}: {
  chat: string
  tab: PanelTab
  page: PanelPage
  /** Does what was chosen; a rejection is the caller's to show, in the words of `message` if it is given. */
  run(action: MenuAction['act'], message?: MenuAction['message']): void
}): React.JSX.Element {
  const { browser } = usePlatform()
  const openFile = useOpenFile(chat)
  const address = page.url || page.opened

  const groups = [
    [
      address !== '' && {
        label: 'Copy link',
        act: () =>
          navigator.clipboard
            .writeText(address)
            .catch((error: unknown) => console.error('Could not copy', error))
      },
      openFile && { label: 'Open file…', act: openFile, message: openFileMessage }
    ],
    [address !== '' && browser && { label: 'Open in your browser', act: () => browser.openInBrowser(tab.id) }]
  ]
    .map((group): MenuAction[] => group.filter((item) => item !== false && item !== undefined))
    .filter((group) => group.length > 0)

  return (
    // Not modal, like the file's: a click on another button works at once.
    <DropdownMenu modal={false}>
      <Hint label="More" side="bottom">
        <DropdownMenuTrigger
          aria-label="More"
          className="grid size-7 shrink-0 place-items-center rounded-lg outline-hidden hover:bg-foreground/10 focus-visible:bg-focus-fill data-popup-open:bg-foreground/10"
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-56">
        {groups.map((group, index) => (
          <Fragment key={group[0].label}>
            {index > 0 && <DropdownMenuSeparator />}
            {group.map(({ label, act, message }) => (
              <DropdownMenuItem key={label} className="h-7" onClick={() => run(act, message)}>
                {label}
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
