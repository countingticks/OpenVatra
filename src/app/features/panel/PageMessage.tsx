import { useState } from 'react'
import { usePlatform } from '@app/platform/usePlatform'
import { Button } from '@app/ui/button'
import { showMessage } from '@app/ui/messages'
import type { PageFailure } from '@shared/browser'
import { focusContent } from './panelFocus'
import type { PanelPage, PanelTab } from './panelSlice'
import { pageHost } from './tabNames'

const reasons: Record<PageFailure, (host: string) => string> = {
  unreachable: (host) => `${host} didn't answer.`,
  local: () => "Pages on this PC or your own network can't be opened here.",
  certificate: (host) => `The certificate of ${host} isn't valid.`,
  file: () => "This kind of file can't be shown here.",
  crashed: () => 'This page stopped working.'
}

/** What stands in the page's place when there is none: an empty tab, or why it failed. */
export function PageMessage({
  tab,
  page,
  reason
}: {
  tab: PanelTab
  page: PanelPage
  /** Says more than the failure's own words. */
  reason?: string
}): React.JSX.Element {
  const { browser } = usePlatform()
  const [stuck, setStuck] = useState(false)
  const { failure } = page

  const reload = (): void => {
    browser?.reload(tab.id).catch((error: unknown) => {
      console.error('Could not reload the page', error)
      showMessage({ text: "Couldn't reload the page", error: true })
    })
    // The button goes as soon as the page loads.
    focusContent()
  }
  const handOver = (): void => {
    setStuck(false)
    browser?.openInBrowser(tab.id).catch((error: unknown) => {
      console.error('Could not open the browser', error)
      setStuck(true)
    })
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center text-[13px] text-muted-foreground">
      {failure === null ? (
        <p>Type an address to open a page.</p>
      ) : (
        <>
          <div role="alert" className="flex max-w-full flex-col gap-1">
            <h2 className="text-sm font-medium text-foreground">
              Couldn&apos;t open this {failure === 'file' ? 'file' : 'page'}
            </h2>
            <p className="wrap-anywhere">{reason ?? reasons[failure](pageHost(page.url || page.opened))}</p>
          </div>
          {failure === 'file' ? (
            <Button variant="outline" onClick={handOver}>
              Open in your browser
            </Button>
          ) : (
            <Button variant="outline" onClick={reload}>
              Try again
            </Button>
          )}
          {stuck && (
            <p role="alert" className="text-destructive">
              Couldn&apos;t open your browser.
            </p>
          )}
        </>
      )}
    </div>
  )
}
