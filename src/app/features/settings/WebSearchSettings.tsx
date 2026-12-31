import { useEffect, useId, useRef, useState } from 'react'
import {
  useDeleteSearchKeyMutation,
  useGetConfigSearchQuery,
  useGetSearchQuery,
  useSetSearchKeyMutation,
  useTestSearchMutation,
  type SearchSettings
} from '@app/core/generated'
import { coreApi } from '@app/core/coreApi'
import { searchSettingsSettled, updateSearchSettings } from '@app/core/searchSettings'
import { useCommitOnUnmount } from '@app/lib/useCommitOnUnmount'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { Dropdown, type DropdownOption } from '@app/ui/Dropdown'
import { showMessage } from '@app/ui/messages'
import { SettingGroup } from '@app/ui/SettingGroup'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { BlockedSites } from './BlockedSites'
import { ProxyRow } from './ProxyRow'
import { textField } from './textField'

type Provider = SearchSettings['provider']
type KeyedProvider = Extract<Provider, 'brave' | 'google' | 'tavily'>

const providers: readonly DropdownOption<Provider>[] = [
  { value: 'duckduckgo', label: 'DuckDuckGo' },
  { value: 'brave', label: 'Brave Search' },
  { value: 'google', label: 'Google', note: 'Serper' },
  { value: 'tavily', label: 'Tavily' },
  { value: 'searxng', label: 'SearXNG' }
]

/** The key field's label for each provider that needs one. */
const keyLabels: Record<KeyedProvider, string> = {
  brave: 'Brave Search key',
  google: 'Serper key',
  tavily: 'Tavily key'
}

const isKeyed = (provider: Provider): provider is KeyedProvider => provider in keyLabels

const addressError = 'Enter an http:// or https:// address.'

const alertOf = (text: string): RowMessage => ({ text, role: 'alert', tone: 'destructive' })

function isWebAddress(text: string): boolean {
  try {
    const { protocol } = new URL(text)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** core's own sentence for a refused request, when it sent one. */
function coreMessage(error: unknown): string | undefined {
  const { status, data } = (error ?? {}) as { status?: unknown; data?: { message?: unknown } }
  return status === 400 && typeof data?.message === 'string' ? data.message : undefined
}

/** Settings › Chat › Web search: which search the globe uses, and the SearXNG address it needs. */
export function WebSearchSettings(): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { data } = useGetConfigSearchQuery()
  const saved = data?.value
  const keySet = useGetSearchQuery().data?.keySet ?? false
  const [setKey] = useSetSearchKeyMutation()
  const [removeKey] = useDeleteSearchKeyMutation()
  const [runTest] = useTestSearchMutation()
  // A test waits for the saves or runs.
  const [testing, setTesting] = useState(false)
  const [proxyInvalid, setProxyInvalid] = useState(false)
  // False once Settings closed: a test that still waits is then not sent.
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])
  // SearXNG chosen with no address yet: shown, but not saved until there is an address to use.
  const [waiting, setWaiting] = useState(false)
  // The address as typed; null shows what core has.
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [failed, setFailed] = useState(false)
  // The key as typed: it lives only here and in the input, and is gone once core has it.
  const [keyDraft, setKeyDraft] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  // The answer to Test, with the setup it was for: it goes away when the setup changes.
  const [keyChanges, setKeyChanges] = useState(0)
  const [tested, setTested] = useState<{ setup: string; ok: boolean; message: string }>()
  const ids = {
    provider: useId(),
    address: useId(),
    addressHint: useId(),
    key: useId(),
    keyHint: useId()
  }

  const provider: Provider = waiting ? 'searxng' : (saved?.provider ?? 'duckduckgo')
  const keyed = isKeyed(provider) ? provider : null

  // Not `keySet`: it follows the provider, and core's new answer may arrive after a test was sent.
  const setupOf = (value: SearchSettings | undefined): string =>
    `${value?.provider}|${value?.searxngUrl}|${value?.proxy}|${keyChanges}`
  const setup = setupOf(saved)
  // What is on screen can't be tested: an address that isn't one, or a key that isn't saved.
  const untestable =
    (provider === 'searxng' && !isWebAddress((draft ?? saved?.searxngUrl ?? '').trim())) ||
    keyDraft.trim() !== '' ||
    proxyInvalid

  function saveKey(): void {
    if (keyed === null || keyDraft.trim() === '') return
    setKeyError(null)
    setKey({ provider: keyed, body: { key: keyDraft } })
      .unwrap()
      .then(
        () => {
          setKeyDraft('')
          setReplacing(false)
          setKeyChanges((count) => count + 1)
        },
        (error: unknown) => setKeyError(coreMessage(error) ?? "Couldn't save the key. Try again.")
      )
  }

  function deleteKey(): void {
    if (keyed === null) return
    setKeyError(null)
    removeKey({ provider: keyed })
      .unwrap()
      .then(
        () => {
          setReplacing(false)
          setKeyChanges((count) => count + 1)
        },
        () => setKeyError("Couldn't remove the key. Try again.")
      )
  }

  async function testSaved(): Promise<void> {
    // Leaving a field for the button has just started its save.
    if (!(await dispatch(searchSettingsSettled())) || !shown.current) return
    // Read from the store, as this render's `saved` is from before those saves.
    const sentFor = setupOf(
      dispatch((_, getState) => coreApi.endpoints.getConfigSearch.select()(getState()).data?.value)
    )
    const answer = await runTest()
      .unwrap()
      .catch(() => ({ ok: false, message: "Couldn't reach core." }))
    setTested({ setup: sentFor, ...answer })
  }

  function test(): void {
    setTesting(true)
    setTested(undefined)
    void testSaved().finally(() => setTesting(false))
  }

  function save(change: Partial<SearchSettings>): void {
    setFailed(false)
    // An address typed since then stays.
    const clearDraft = (): void => setDraft((now) => (now === draft ? null : now))
    dispatch(updateSearchSettings(change)).then(
      () => {
        clearDraft()
        // Not before: the address row would go while it is saved, and Test would move from under the mouse.
        if (change.searxngUrl !== undefined) setWaiting(false)
      },
      () => {
        setFailed(true)
        setWaiting(false)
        clearDraft()
      }
    )
  }

  // The address row taken away while edited: what leaving it does, but a refusal is a message. It lives here, as
  // this component outlives the row.
  const noteAddress = useCommitOnUnmount((typed) => {
    const text = typed.trim()
    if (text === '' && !saved?.searxngUrl) return
    if (!isWebAddress(text)) {
      return showMessage({ text: `The SearXNG address wasn't saved. ${addressError}`, error: true })
    }
    if (text === saved?.searxngUrl && !waiting) return
    dispatch(updateSearchSettings({ provider: 'searxng', searxngUrl: text })).catch(() =>
      showMessage({ text: "The SearXNG address wasn't saved.", error: true })
    )
  })

  function choose(next: Provider): void {
    noteAddress(null)
    setInvalid(false)
    // A key typed for one provider never goes to another.
    setKeyDraft('')
    setReplacing(false)
    setKeyError(null)
    if (next === 'searxng' && !saved?.searxngUrl) {
      setWaiting(true)
      return
    }
    setWaiting(false)
    save({ provider: next })
  }

  function commitAddress(): void {
    noteAddress(null)
    if (draft === null) return
    const text = draft.trim()
    if (text === '' && !saved?.searxngUrl) return
    if (!isWebAddress(text)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    if (text === saved?.searxngUrl && !waiting) {
      setDraft(null)
      return
    }
    save({ provider: 'searxng', searxngUrl: text })
  }

  const keyIsSaved = keySet && !replacing
  const row =
    provider === 'searxng' ? (
      <SettingRow
        label="SearXNG address"
        controlId={ids.address}
        hintId={ids.addressHint}
        hint={waiting ? 'Enter your SearXNG address to turn it on.' : undefined}
        message={invalid ? alertOf(addressError) : undefined}
      >
        <input
          id={ids.address}
          type="text"
          value={draft ?? saved?.searxngUrl ?? ''}
          placeholder="http://localhost:8888"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={waiting || invalid ? ids.addressHint : undefined}
          onChange={(event) => {
            // Gone now and not when the field is left: the click on Test that leaves it would miss a button that moves.
            setInvalid(false)
            setFailed(false)
            noteAddress(event.target.value)
            setDraft(event.target.value)
          }}
          onBlur={commitAddress}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitAddress()
          }}
          className={cn(textField, 'w-[260px]')}
        />
      </SettingRow>
    ) : keyed !== null ? (
      <SettingRow
        label={keyLabels[keyed]}
        controlId={keyIsSaved ? undefined : ids.key}
        hintId={ids.keyHint}
        hint={keyIsSaved ? 'Key saved' : 'Stored encrypted on this PC'}
        message={keyError === null ? undefined : alertOf(keyError)}
      >
        {keyIsSaved ? (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setReplacing(true)}>
              Replace
            </Button>
            <Button variant="outline" size="sm" onClick={deleteKey}>
              Remove
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <input
              id={ids.key}
              type="password"
              value={keyDraft}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={keyError !== null || undefined}
              aria-describedby={ids.keyHint}
              onChange={(event) => setKeyDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveKey()
              }}
              className={cn(textField, 'w-[220px]')}
            />
            <Button variant="outline" size="sm" disabled={keyDraft.trim() === ''} onClick={saveKey}>
              Save
            </Button>
            {keySet && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setReplacing(false)
                  setKeyDraft('')
                  setKeyError(null)
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        )}
      </SettingRow>
    ) : null

  return (
    <SettingGroup title="Web search">
      {saved && (
        <>
          <SettingRow
            label="Provider"
            labelId={ids.provider}
            message={failed ? alertOf("Couldn't save. Try again.") : undefined}
          >
            <Dropdown labelledBy={ids.provider} value={provider} options={providers} onChange={choose} />
          </SettingRow>
          {row}
          <SettingRow
            label="Test"
            message={
              tested?.setup === setup
                ? { text: tested.message, role: 'status', tone: tested.ok ? undefined : 'destructive' }
                : undefined
            }
          >
            <Button variant="outline" size="sm" disabled={untestable || testing} onClick={test}>
              {testing ? 'Testing…' : 'Test'}
            </Button>
          </SettingRow>
          <BlockedSites sites={saved.blockedDomains ?? []} />
          <ProxyRow proxy={saved.proxy ?? null} onInvalid={setProxyInvalid} />
        </>
      )}
    </SettingGroup>
  )
}
