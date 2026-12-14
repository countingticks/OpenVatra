import { useEffect, useState } from 'react'
import { SettingGroup } from '@app/ui/SettingGroup'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { usePlatform } from '@app/platform/usePlatform'
import { Button } from '@app/ui/button'
import type { AppFolder, FileLocations as Locations } from '@shared/ipc'

const rows: {
  folder: AppFolder
  label: string
  buttonName: string
  path: (locations: Locations) => string
}[] = [
  {
    folder: 'settings',
    label: 'Settings',
    buttonName: 'Open the settings file folder',
    path: (locations) => locations.settingsFile
  },
  {
    folder: 'logs',
    label: 'Logs',
    buttonName: 'Open the logs folder',
    path: (locations) => locations.logsFolder
  }
]

const unreadable: RowMessage = {
  text: 'The file locations could not be read.',
  role: 'alert',
  tone: 'destructive'
}
const notOpened: RowMessage = { text: 'That folder could not be opened.', role: 'alert', tone: 'destructive' }

/** Where OpenVatra keeps its files, e.g. to attach the log to a bug report. Main decides the paths. */
export function FileLocations(): React.JSX.Element {
  const { files } = usePlatform()
  const [locations, setLocations] = useState<Locations>()
  const [unread, setUnread] = useState(false)
  // The folder that failed to open, until the next press of either button.
  const [failed, setFailed] = useState<AppFolder>()

  useEffect(() => {
    let current = true
    files
      ?.locations()
      .then((found) => current && setLocations(found))
      .catch(() => current && setUnread(true))
    // Ignore an answer that arrives after the page is gone.
    return () => {
      current = false
    }
  }, [files])

  async function open(folder: AppFolder): Promise<void> {
    setFailed(undefined)
    try {
      await files?.openFolder(folder)
    } catch {
      setFailed(folder)
    }
  }

  return (
    <SettingGroup title="Files">
      {rows.map((row) => {
        // The read error sits on the first row only; a failed open replaces it there.
        const message =
          failed === row.folder ? notOpened : unread && row.folder === 'settings' ? unreadable : undefined
        return (
          <SettingRow
            key={row.folder}
            label={row.label}
            path
            hint={locations ? row.path(locations) : unread ? undefined : '…'}
            message={message}
          >
            <Button
              variant="outline"
              size="sm"
              aria-label={row.buttonName}
              onClick={() => void open(row.folder)}
            >
              Open folder
            </Button>
          </SettingRow>
        )
      })}
    </SettingGroup>
  )
}
