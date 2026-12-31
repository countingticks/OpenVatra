import { memo } from 'react'
import { ResumeDownloadsDialog, useModelSettingsReady } from '@app/features/models'
import { SettingsDialog } from '@app/features/settings'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { paletteClosed, selectPaletteOpen, selectSettingsOpen, settingsClosed } from '@app/store/uiSlice'
import { ErrorBoundary } from '@app/ui/ErrorBoundary'
import { showMessage } from '@app/ui/messages'
import { CommandPalette } from './CommandPalette'

/** The dialogs that open over any tab. Each fails on its own, so the others go on working. */
export const DialogHost = memo(function DialogHost(): React.JSX.Element {
  // Keeps Settings › Models' answers loaded, so it opens with its real values in place.
  useModelSettingsReady()
  const dispatch = useAppDispatch()
  const settingsOpen = useAppSelector(selectSettingsOpen)
  const paletteOpen = useAppSelector(selectPaletteOpen)

  const failed = (text: string): void => showMessage({ text, error: true })

  return (
    <>
      {/* Closing changes `place`: the boundary draws the dialog again, closed, and the next opening mounts it anew. */}
      <ErrorBoundary
        place={settingsOpen}
        fallback={null}
        onError={() => {
          dispatch(settingsClosed())
          failed("Settings couldn't be shown")
        }}
      >
        <SettingsDialog />
      </ErrorBoundary>
      {/* No `place`: mounted anew it would offer the same downloads and fail again. */}
      <ErrorBoundary
        fallback={null}
        onError={() => failed("Unfinished downloads couldn't be shown. They are in Settings › Models.")}
      >
        <ResumeDownloadsDialog />
      </ErrorBoundary>
      <ErrorBoundary
        place={paletteOpen}
        fallback={null}
        onError={() => {
          dispatch(paletteClosed())
          failed("Search couldn't be shown")
        }}
      >
        <CommandPalette />
      </ErrorBoundary>
    </>
  )
})
