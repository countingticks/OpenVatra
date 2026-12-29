import { memo, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, X } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { showMessage } from '@app/ui/messages'
import { typedAddress } from '@shared/webAddress'
import { addressId, focusAddress } from './panelFocus'
import { PageMenu } from './PageMenu'
import { pageOpened, selectChatPanel, type PanelPage, type PanelTab } from './panelSlice'
import { tabName } from './tabNames'
import { ToolButton } from './ToolButton'

const steerFailures = {
  back: "Couldn't go back",
  forward: "Couldn't go forward",
  reload: "Couldn't reload the page",
  stop: "Couldn't stop loading"
}

/** The row under the tabs for a web page: its way back and forth, its address to read or to type another, its menu. */
export const PageToolbar = memo(function PageToolbar({
  chat,
  tab,
  page
}: {
  chat: string
  tab: PanelTab
  page: PanelPage
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { browser } = usePlatform()
  const open = useAppSelector((state) => selectChatPanel(state, chat).open)
  const address = page.url || page.opened
  /** The address being edited, and what it was before; null: it follows the page. */
  const [edited, setEdited] = useState<{ text: string; from: string } | null>(null)
  const [invalid, setInvalid] = useState(false)
  /** Where the page was when an action failed: another page ends the message. */
  const [failure, setFailure] = useState<{ address: string; message: string } | null>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
      if (event.key.toLowerCase() !== 'l' || document.querySelector('[role="dialog"][data-open]')) return
      event.preventDefault()
      focusAddress()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  const run = (action: () => Promise<void> | void, message?: (error: unknown) => string): void => {
    setFailure(null)
    Promise.resolve(action()).catch((error: unknown) => {
      console.error('An action of the page menu failed', error)
      setFailure({ address, message: message?.(error) ?? "Couldn't open your browser." })
    })
  }
  const steer = (action: keyof typeof steerFailures): void => {
    browser?.[action](tab.id).catch((error: unknown) => {
      console.error('Could not steer the page', error)
      showMessage({ text: steerFailures[action], error: true })
    })
  }
  const edit = (text: string, from: string): void => {
    setEdited({ text, from })
    setInvalid(false)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      const url = typedAddress(event.currentTarget.value)
      setInvalid(url === null)
      if (url === null) return
      dispatch(pageOpened({ chat, url, key: tab.key }))
      // It still has the focus where the page doesn't take it, and shows what loads.
      setEdited(null)
    } else if (event.key === 'Escape' && (invalid || (edited !== null && edited.text !== edited.from))) {
      // Its own Esc; the next one is the panel's.
      event.preventDefault()
      edit(address, address)
    }
  }

  return (
    <>
      <div
        role="toolbar"
        aria-label={tabName(tab)}
        className="relative flex h-[38px] shrink-0 items-center gap-0.5 border-b px-2"
      >
        <ToolButton label="Back" icon={ArrowLeft} disabled={!page.canGoBack} onClick={() => steer('back')} />
        <ToolButton
          label="Forward"
          icon={ArrowRight}
          disabled={!page.canGoForward}
          onClick={() => steer('forward')}
        />
        {page.loading ? (
          <ToolButton label="Stop" icon={X} onClick={() => steer('stop')} />
        ) : (
          <ToolButton
            label="Reload"
            icon={RotateCw}
            disabled={page.opened === ''}
            onClick={() => steer('reload')}
          />
        )}
        <input
          id={addressId}
          aria-label="Address"
          aria-invalid={invalid || undefined}
          spellCheck={false}
          autoComplete="off"
          value={edited?.text ?? address}
          title={address || undefined}
          onFocus={(event) => {
            edit(address, address)
            event.currentTarget.select()
          }}
          onChange={(event) => edit(event.currentTarget.value, edited?.from ?? address)}
          onBlur={() => {
            setEdited(null)
            setInvalid(false)
          }}
          onKeyDown={onKeyDown}
          className={cn(
            'mx-1 h-7 min-w-0 flex-1 rounded-lg border bg-muted px-2.5 text-center text-[13px] text-ellipsis outline-hidden focus:bg-background focus:text-left',
            invalid ? 'border-destructive' : 'border-transparent focus:border-muted-foreground'
          )}
        />
        <PageMenu chat={chat} tab={tab} page={page} run={run} />
        {page.loading && (
          // Over the row's own line: the page starts right below.
          <div
            role="progressbar"
            aria-label="Loading"
            className="page-loading absolute inset-x-0 -bottom-px h-0.5"
          />
        )}
      </div>
      {failure?.address === address && (
        <p role="alert" className="border-b px-4 py-1.5 text-[13px] text-destructive select-text">
          {failure.message}
        </p>
      )}
    </>
  )
})
