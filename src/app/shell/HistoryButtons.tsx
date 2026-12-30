import { memo } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { selectCanGoBack, selectCanGoForward, wentBack, wentForward } from '@app/store/uiSlice'
import { Hint } from '@app/ui/Hint'
import { iconButton } from '@app/ui/iconButton'
import { cn } from '@app/lib/utils'

/** The title bar's Back and Forward. */
export const HistoryButtons = memo(function HistoryButtons(): React.JSX.Element {
  const dispatch = useAppDispatch()
  const canGoBack = useAppSelector(selectCanGoBack)
  const canGoForward = useAppSelector(selectCanGoForward)

  return (
    <>
      {/* Dimmed (disabled) when there's nowhere to go; a disabled button gets no pointer events, so no hint. */}
      <Hint label="Back" shortcut="Alt+ArrowLeft" side="bottom">
        <button
          type="button"
          aria-label="Back"
          aria-keyshortcuts="Alt+ArrowLeft"
          disabled={!canGoBack}
          onClick={() => dispatch(wentBack())}
          className={cn(iconButton, 'max-[624px]:hidden')}
        >
          <ArrowLeft aria-hidden className="size-[18px]" />
        </button>
      </Hint>
      <Hint label="Forward" shortcut="Alt+ArrowRight" side="bottom">
        <button
          type="button"
          aria-label="Forward"
          aria-keyshortcuts="Alt+ArrowRight"
          disabled={!canGoForward}
          onClick={() => dispatch(wentForward())}
          className={cn(iconButton, 'max-[624px]:hidden')}
        >
          <ArrowRight aria-hidden className="size-[18px]" />
        </button>
      </Hint>
    </>
  )
})
