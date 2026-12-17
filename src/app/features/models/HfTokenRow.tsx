import { useId, useState } from 'react'
import { useDeleteHfTokenMutation, useGetHfQuery, useSetHfTokenMutation } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { Button } from '@app/ui/button'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { failureCode, failureReason } from './modelText'

const textField =
  'h-8 rounded-md border border-input bg-transparent px-2.5 text-[13px] outline-none aria-invalid:border-destructive'

const alertOf = (text: string): RowMessage => ({ text, role: 'alert', tone: 'destructive' })

/** Settings › Models › Advanced: the Hugging Face token that opens gated repos. */
export function HfTokenRow(): React.JSX.Element | null {
  const { data } = useGetHfQuery()
  const [setToken] = useSetHfTokenMutation()
  const [removeToken] = useDeleteHfTokenMutation()
  // The token as typed: it lives only here and in the input, and is gone once core has it.
  const [draft, setDraft] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = { input: useId(), hint: useId() }

  if (!data) return null
  const saved = data.token === 'saved'
  const showSaved = saved && !replacing

  function save(): void {
    if (draft.trim() === '') return
    setError(null)
    setToken({ hfTokenBody: { token: draft } })
      .unwrap()
      .then(
        () => {
          setDraft('')
          setReplacing(false)
        },
        (failure: unknown) =>
          setError(
            failureCode(failure) === 'invalid_key'
              ? failureReason(failure)
              : "Couldn't save the token. Try again."
          )
      )
  }

  function remove(): void {
    setError(null)
    removeToken()
      .unwrap()
      .then(
        () => setReplacing(false),
        () => setError("Couldn't remove the token. Try again.")
      )
  }

  return (
    <SettingRow
      label="Hugging Face token"
      controlId={showSaved ? undefined : ids.input}
      hintId={ids.hint}
      hint={showSaved ? 'Token saved' : 'For gated models. Stored encrypted on this PC'}
      message={error === null ? undefined : alertOf(error)}
    >
      {showSaved ? (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setReplacing(true)}>
            Replace
          </Button>
          <Button variant="outline" size="sm" onClick={remove}>
            Remove
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <input
            id={ids.input}
            type="password"
            value={draft}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error !== null || undefined}
            aria-describedby={ids.hint}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save()
            }}
            className={cn(textField, 'w-[220px]')}
          />
          <Button variant="outline" size="sm" disabled={draft.trim() === ''} onClick={save}>
            Save
          </Button>
          {saved && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setReplacing(false)
                setDraft('')
                setError(null)
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      )}
    </SettingRow>
  )
}
