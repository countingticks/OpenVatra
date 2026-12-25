import { useId, useRef, useState } from 'react'
import { updateSearchSettings } from '@app/core/searchSettings'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { textField } from './textField'

const addressError = 'Enter an address like http://localhost:8080.'
const saveError = "Couldn't save. Try again."

/**
 * The address as core takes it, exactly http://host:port; null for no proxy, undefined when it is neither. The port
 * is read from the text, because URL drops the port 80 of an http address.
 */
function proxyAddress(typed: string): string | null | undefined {
  let text = typed.trim()
  if (text === '') return null
  if (!text.includes('://')) text = `http://${text}`
  text = text.replace(/^http:/i, 'http:').replace(/\/$/, '')
  const port = /^http:\/\/(?:\[[^\]/?#@]+\]|[^\s/?#@:[\]\\]+):(\d{1,5})$/.exec(text)?.[1]
  return port !== undefined && Number(port) >= 1 && Number(port) <= 65535 && URL.canParse(text)
    ? text
    : undefined
}

/** The proxy web searches go through, saved on Enter and when the field is left. */
export function ProxyRow({ proxy }: { proxy: string | null }): React.JSX.Element {
  const dispatch = useAppDispatch()
  // The address as typed; null shows what core has.
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What is on its way to core: leaving the field after Enter must not send it again.
  const sending = useRef<{ proxy: string | null } | null>(null)
  const ids = { field: useId(), hint: useId() }

  function commit(): void {
    if (draft === null) return
    const next = proxyAddress(draft)
    if (next === undefined) return setError(addressError)
    setError(null)
    if (next === (sending.current ? sending.current.proxy : proxy)) {
      if (!sending.current) setDraft(null)
      return
    }
    const sent = { proxy: next }
    sending.current = sent
    const done = (): void => {
      if (sending.current === sent) sending.current = null
      // Text typed since then stays.
      setDraft((now) => (now === draft ? null : now))
    }
    dispatch(updateSearchSettings({ proxy: next })).then(done, () => {
      done()
      setError(saveError)
    })
  }

  const message: RowMessage | undefined =
    error === null ? undefined : { text: error, role: 'alert', tone: 'destructive' }

  return (
    <SettingRow
      label="Web search proxy"
      controlId={ids.field}
      hintId={ids.hint}
      hint="For searches and the pages they read, not for the side panel's browser"
      message={message}
    >
      <input
        id={ids.field}
        type="text"
        value={draft ?? proxy ?? ''}
        placeholder="http://localhost:8080"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error === addressError || undefined}
        aria-describedby={ids.hint}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
        className={cn(textField, 'w-[260px]')}
      />
    </SettingRow>
  )
}
