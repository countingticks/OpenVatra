import { useId, useState } from 'react'
import { EyeOff } from 'lucide-react'
import { coreApi } from '@app/core/coreApi'
import { useGetConfigApiQuery, useGetLocalApiQuery } from '@app/core/generated'
import { WholeNumberInput } from '@app/features/models'
import { cn } from '@app/lib/utils'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppDispatch } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { CopyButton } from '@app/ui/CopyButton'
import { Hint } from '@app/ui/Hint'
import { SettingGroup } from '@app/ui/SettingGroup'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { Switch } from '@app/ui/switch'
import { updateLocalApiSettings } from './localApiConfig'

const textField =
  'h-8 rounded-md border border-input bg-transparent px-2.5 text-[13px] outline-none aria-invalid:border-destructive'

const alertOf = (text: string): RowMessage => ({ text, role: 'alert', tone: 'destructive' })

const saveFailed = "Couldn't save the setting. Try again."

/** Settings › General: lets other apps on this PC use the models, OpenAI-style, with its port, address and key. */
export function LocalApiSettings(): React.JSX.Element | null {
  const { data: section } = useGetConfigApiQuery()
  const { data: status } = useGetLocalApiQuery()
  const { apiKey } = usePlatform()
  const dispatch = useAppDispatch()
  // The key lives only here: hidden, turned off or unmounted, it is gone.
  const [key, setKey] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [errors, setErrors] = useState<{ enabled?: string; port?: string; key?: string }>({})
  const ids = { enabled: useId(), hint: useId(), port: useId() }

  if (!section || !status) return null
  const { enabled, port } = section.value
  if (!enabled && (key !== null || confirming)) {
    setKey(null)
    setConfirming(false)
  }

  function save(change: { enabled: boolean } | { port: number }): void {
    const field = 'enabled' in change ? 'enabled' : 'port'
    setErrors((now) => ({ ...now, [field]: undefined }))
    dispatch(updateLocalApiSettings(change)).catch(() =>
      setErrors((now) => ({ ...now, [field]: saveFailed }))
    )
  }

  function fetchKey(action: 'show' | 'new'): void {
    setErrors((now) => ({ ...now, key: undefined }))
    apiKey?.(action).then(
      (next) => {
        setKey(next)
        setConfirming(false)
        if (action === 'new') dispatch(coreApi.util.invalidateTags(['api']))
      },
      () =>
        setErrors((now) => ({
          ...now,
          key: action === 'show' ? "Couldn't read the key. Try again." : "Couldn't make a new key. Try again."
        }))
    )
  }

  const address = `http://127.0.0.1:${status.port}/v1`
  const addressMessage: RowMessage = status.error
    ? alertOf(status.error)
    : { text: status.listening ? 'Listening' : 'Starting…', role: 'status' }

  return (
    <SettingGroup title="Local API">
      <SettingRow
        label="Local API"
        hint="Lets other apps on this PC use your models, OpenAI-style"
        hintId={ids.hint}
        controlId={ids.enabled}
        message={errors.enabled === undefined ? undefined : alertOf(errors.enabled)}
      >
        <Switch
          id={ids.enabled}
          aria-describedby={ids.hint}
          checked={enabled}
          onCheckedChange={(checked) => save({ enabled: checked })}
        />
      </SettingRow>

      <SettingRow
        label="Port"
        hintId={ids.port}
        message={errors.port === undefined ? undefined : alertOf(errors.port)}
      >
        <WholeNumberInput
          key={port}
          label="Port"
          min={1024}
          max={65535}
          stored={port}
          initial={port}
          onCommit={(next) => save({ port: next })}
          onProblem={(problem) => setErrors((now) => ({ ...now, port: problem }))}
          describedBy={ids.port}
        />
      </SettingRow>

      {enabled && (
        <>
          <SettingRow label="Address" message={addressMessage}>
            <div className="flex items-center gap-1">
              <input
                readOnly
                aria-label="Address"
                value={address}
                className={cn(textField, 'w-[260px] font-mono select-text')}
              />
              <CopyButton text={address} label="Copy address" />
            </div>
          </SettingRow>

          {apiKey && (
            <SettingRow
              label="API key"
              message={
                errors.key !== undefined
                  ? alertOf(errors.key)
                  : confirming
                    ? { text: 'Apps using the current key will stop working.', role: 'status' }
                    : undefined
              }
            >
              <div
                // Keyed by what it shows: else React would turn the pressed New key into Cancel, with the focus on it.
                key={confirming ? 'confirm' : key !== null ? 'key' : 'buttons'}
                className="flex items-center gap-1"
              >
                {confirming ? (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => fetchKey('new')}>
                      Replace key
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
                      Cancel
                    </Button>
                  </div>
                ) : key !== null ? (
                  <>
                    <Hint label="Hide">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Hide key"
                        onClick={() => setKey(null)}
                      >
                        <EyeOff aria-hidden className="size-3.5" />
                      </Button>
                    </Hint>
                    <input
                      readOnly
                      aria-label="API key"
                      value={key}
                      className={cn(textField, 'w-[260px] font-mono select-text')}
                    />
                    <CopyButton text={key} label="Copy key" />
                  </>
                ) : (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => fetchKey('show')}>
                      Show key
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
                      New key
                    </Button>
                  </div>
                )}
              </div>
            </SettingRow>
          )}
        </>
      )}
    </SettingGroup>
  )
}
