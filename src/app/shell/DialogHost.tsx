import { memo } from 'react'
import { ResumeDownloadsDialog, useModelSettingsReady } from '@app/features/models'
import { SettingsDialog } from '@app/features/settings'
import { CommandPalette } from './CommandPalette'
import { ErrorBoundary } from '@app/ui/ErrorBoundary'

/** The dialogs that open over any tab. */
export const DialogHost = memo(function DialogHost(): React.JSX.Element {
  // Keeps Settings › Models' answers loaded, so it opens with its real values in place.
  useModelSettingsReady()
  return (
    <ErrorBoundary>
      <SettingsDialog />
      <ResumeDownloadsDialog />
      <CommandPalette />
    </ErrorBoundary>
  )
})
