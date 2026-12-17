import { useId, useState } from 'react'
import { useGetConfigCatalogQuery, useRefreshCatalogMutation } from '@app/core/generated'
import { useAppDispatch } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { Switch } from '@app/ui/switch'
import { updateCatalogSettings } from './catalogSettings'
import { failureCode, failureReason } from './modelText'

const alertOf = (text: string): RowMessage => ({ text, role: 'alert', tone: 'destructive' })

/** Settings › Models › Advanced: whether core checks daily for a newer suggested-models list, and a check right now. */
export function SuggestionsRows(): React.JSX.Element | null {
  const { data } = useGetConfigCatalogQuery()
  const [refresh, { isLoading }] = useRefreshCatalogMutation()
  const dispatch = useAppDispatch()
  const [saveError, setSaveError] = useState(false)
  const [message, setMessage] = useState<RowMessage>()
  const ids = { auto: useId(), hint: useId() }

  if (!data) return null

  function check(): void {
    setMessage(undefined)
    refresh()
      .unwrap()
      .then(
        (result) =>
          setMessage({
            text: result.updated
              ? 'New suggestions are in Get more models.'
              : 'You have the newest suggestions.',
            role: 'status'
          }),
        (failure: unknown) =>
          setMessage(
            alertOf(failureCode(failure) !== null ? failureReason(failure) : "Couldn't check. Try again.")
          )
      )
  }

  return (
    <>
      <SettingRow
        label="Update suggestions automatically"
        hint="Checks once a day for a newer list signed by OpenVatra"
        hintId={ids.hint}
        controlId={ids.auto}
        message={saveError ? alertOf("Couldn't save the setting. Try again.") : undefined}
      >
        <Switch
          id={ids.auto}
          aria-describedby={ids.hint}
          checked={data.value.autoRefresh}
          onCheckedChange={(autoRefresh) => {
            setSaveError(false)
            dispatch(updateCatalogSettings({ autoRefresh })).catch(() => setSaveError(true))
          }}
        />
      </SettingRow>

      <SettingRow label="Suggested models" message={message}>
        <Button variant="outline" size="sm" disabled={isLoading} onClick={check}>
          {isLoading ? 'Checking…' : 'Check now'}
        </Button>
      </SettingRow>
    </>
  )
}
