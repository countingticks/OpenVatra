import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@app/ui/button'
import {
  DownloadingGroup,
  EmbeddingSelect,
  GetMoreModels,
  GpuSection,
  InstalledList,
  ModelPage,
  useFreshHardware,
  useModelGone,
  useModels,
  VramHeadroom,
  PromptCacheRows,
  HfTokenRow,
  SuggestionsRows
} from '@app/features/models'
import { Dropdown } from '@app/ui/Dropdown'
import { showMessage } from '@app/ui/messages'
import { SettingGroup } from '@app/ui/SettingGroup'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import { useGetEnginesQuery } from '@app/core/generated'
import { usePlatform } from '@app/platform/usePlatform'
import { useEngineSettings } from '@app/features/models'
import { useLlamacppSettings } from '@app/features/models'
import { firstOnPage, idleOptions, installedPageOf, useModelSettingsReady } from '@app/features/models'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { selectSettings, settingsChanged } from '@app/store/settingsSlice'
import { modelsPageOpened, selectModelsPage } from '@app/store/uiSlice'
import type { LlamacppChange } from '@app/features/models'
import type { PickTarget } from '@shared/ipc'

function run(action: () => Promise<void>, failure: string): void {
  action().catch((error: unknown) => {
    console.error('Models service action failed', error)
    showMessage({ text: failure, error: true })
  })
}

/** Settings → Models: the GPU, folder, unload timer, the models themselves, and behind Advanced the engine and service. */
export function ModelsSection(): React.JSX.Element {
  const { showAdvancedModels: showAdvanced } = useAppSelector(selectSettings)
  const { value: llamacpp, effective, update } = useLlamacppSettings()
  const { value: engine, update: updateEngine } = useEngineSettings()
  const ready = useModelSettingsReady()
  // Here, not in the memory line: coming back from Get more models must not hide the numbers again.
  const { fresh } = useFreshHardware()
  const dispatch = useAppDispatch()
  const { files, core } = usePlatform()
  const idleId = useId()
  const advancedId = useId()
  const foldersHintId = useId()
  const engineHintId = useId()
  // A refusal belongs to the row whose control was used, and stays until that row is used again.
  const [problems, setProblems] = useState<Partial<Record<'modelsDir' | 'llamaServer' | 'idle', string>>>({})
  const setProblem = (row: 'modelsDir' | 'llamaServer' | 'idle', text: string | undefined): void =>
    setProblems((current) => ({ ...current, [row]: text }))
  const messageOf = (row: 'modelsDir' | 'llamaServer' | 'idle'): RowMessage | undefined => {
    const text = problems[row]
    return text ? { text, role: 'alert', tone: 'destructive' } : undefined
  }
  const current = useAppSelector(selectModelsPage)
  const page = current.page
  const openId = current.page === 'model' ? current.id : null
  const models = useModels()
  // `moved` is for the focus: only a page reached from another one takes it, not the page the section first shows.
  // `returnTo` is the model whose page the list has just come back from: its row takes the focus.
  const [seen, setSeen] = useState<{
    page: typeof page
    id: string | null
    moved: boolean
    returnTo: string | undefined
  }>({ page, id: openId, moved: false, returnTo: undefined })
  // Here, not in the list: it stays through a trip to another page.
  const [installedPage, setInstalledPage] = useState(0)
  if (seen.page !== page || seen.id !== openId) {
    const cameBack = page === 'list' && seen.page === 'model' ? (seen.id ?? undefined) : undefined
    let returnTo = cameBack
    if (cameBack !== undefined) {
      // The model may have moved while its page was open (it was loaded or unloaded): the list shows where it is now.
      const where = installedPageOf(models, cameBack)
      if (where !== undefined) setInstalledPage(where)
      // A model that is gone leaves the focus to the first row shown, or to Get more models when none is left.
      else returnTo = firstOnPage(models, installedPage)
    }
    setSeen({ page, id: openId, moved: true, returnTo })
  }
  // A removed model's page has nothing left to show.
  const gone = useModelGone(openId)
  useEffect(() => {
    if (gone) dispatch(modelsPageOpened({ page: 'list' }))
  }, [gone, dispatch])
  const moreButton = useRef<HTMLButtonElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  // Back from Get more models takes its button with it; the list gives focus back to the button that opened it. Going
  // through the nav leaves focus where it is.
  useLayoutEffect(() => {
    if (!seen.moved || seen.page !== 'list') return
    const active = document.activeElement
    if (!active || active === document.body) moreButton.current?.focus({ preventScroll: true })
  }, [seen])
  // Only for the label; without core's answer, "Bundled (Vulkan)" is still true.
  const bundledTag = useGetEnginesQuery().data?.bundled.tag ?? null
  const bundledText = `Bundled (${bundledTag ? `${bundledTag}, ` : ''}Vulkan)`

  // Main shows the dialog and saves the choice in core; the new path arrives through core's config.changed.
  async function pick(target: PickTarget): Promise<void> {
    const row = target === 'modelsDir' ? 'modelsDir' : 'llamaServer'
    setProblem(row, undefined)
    try {
      await files?.pick(target)
    } catch {
      setProblem(row, 'That path could not be saved.')
    }
  }

  function change(next: LlamacppChange): void {
    setProblem('idle', undefined)
    update(next).catch((error: Error) => setProblem('idle', error.message))
  }

  async function openModelsFolder(): Promise<void> {
    setProblem('modelsDir', undefined)
    try {
      await files?.openFolder('models')
    } catch {
      setProblem('modelsDir', 'That folder could not be opened.')
    }
  }

  function restoreDefaultFolder(): void {
    setProblem('modelsDir', undefined)
    // Read now: the list may be empty a moment after the folder changes.
    const hadModels = models.length > 0
    update({ modelsDir: null }).then(
      () => {
        // The pressed button is gone with the chosen folder.
        openButton.current?.focus()
        if (hadModels) showMessage({ text: 'Your models stay in the old folder. Nothing was moved.' })
      },
      (error: Error) => setProblem('modelsDir', error.message)
    )
  }

  function restoreBundled(): void {
    setProblem('llamaServer', undefined)
    updateEngine({ path: null }).catch((error: Error) => setProblem('llamaServer', error.message))
  }

  const idle = idleOptions.find((option) => option.minutes === llamacpp.idleUnloadMinutes) ?? idleOptions[1]
  const modelsDir = llamacpp.modelsDir ?? effective?.modelsDir ?? null

  // Until core has answered, every value here would be a default that then switches.
  if (!ready) return <div className="flex flex-col" />

  if (page === 'more') {
    return (
      <div className="flex flex-col">
        <GetMoreModels focusSearch={seen.moved} />
      </div>
    )
  }

  if (current.page === 'model') {
    return (
      <div className="flex flex-col">
        <ModelPage id={current.id} />
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <GpuSection fresh={fresh} />

      <DownloadingGroup />

      <SettingGroup
        title="Installed"
        action={
          <Button
            ref={moreButton}
            variant="ghost"
            size="sm"
            className="-mr-2.5 text-muted-foreground"
            onClick={() => dispatch(modelsPageOpened({ page: 'more' }))}
          >
            Get more models
          </Button>
        }
      >
        <InstalledList
          page={installedPage}
          onPage={(next) => {
            setInstalledPage(next)
            // The row has had its focus; paging back must not take it from the pager.
            setSeen((last) => ({ ...last, returnTo: undefined }))
          }}
          onOpen={(id) => dispatch(modelsPageOpened({ page: 'model', id }))}
          focusId={seen.returnTo}
        />
      </SettingGroup>

      <SettingGroup title="Storage">
        <SettingRow
          label="Models folder"
          hint={modelsDir ?? 'The OpenVatra\\Models folder in your user folder'}
          path={modelsDir !== null}
          hintId={foldersHintId}
          message={messageOf('modelsDir')}
        >
          <div className="flex items-center gap-1">
            {llamacpp.modelsDir !== null && (
              <Button variant="outline" size="sm" onClick={restoreDefaultFolder}>
                Use default
              </Button>
            )}
            {files && (
              <>
                <Button
                  ref={openButton}
                  variant="outline"
                  size="sm"
                  aria-label="Open the models folder"
                  aria-describedby={foldersHintId}
                  onClick={() => void openModelsFolder()}
                >
                  Open folder
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Browse for Models folder"
                  aria-describedby={foldersHintId}
                  onClick={() => void pick('modelsDir')}
                >
                  Change…
                </Button>
              </>
            )}
          </div>
        </SettingRow>
        <SettingRow label="Unload idle models" labelId={idleId} message={messageOf('idle')}>
          <Dropdown
            labelledBy={idleId}
            value={idle.value}
            options={idleOptions}
            onChange={(value) => {
              const option = idleOptions.find((candidate) => candidate.value === value)
              if (option) change({ idleUnloadMinutes: option.minutes })
            }}
          />
        </SettingRow>
      </SettingGroup>

      <div className="mt-7">
        <button
          type="button"
          aria-expanded={showAdvanced}
          aria-controls={advancedId}
          onClick={() => dispatch(settingsChanged({ showAdvancedModels: !showAdvanced }))}
          className="flex h-7 items-center gap-1 rounded-sm pr-1.5 pl-0.5 text-[13px] font-medium text-muted-foreground hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden"
        >
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 transition-transform', showAdvanced && 'rotate-90')}
          />
          Advanced
        </button>
        <div id={advancedId}>
          {showAdvanced && (
            <div className="*:last:border-b-0">
              <SettingRow
                label="llama-server.exe"
                hint={engine.path ?? bundledText}
                path={engine.path !== null}
                hintId={engineHintId}
                message={messageOf('llamaServer')}
              >
                <div className="flex items-center gap-1">
                  {engine.path && (
                    <Button variant="outline" size="sm" onClick={restoreBundled}>
                      Use bundled
                    </Button>
                  )}
                  {files && (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label="Browse for llama-server.exe"
                      aria-describedby={engineHintId}
                      onClick={() => void pick('llamaServer')}
                    >
                      Use my own…
                    </Button>
                  )}
                </div>
              </SettingRow>
              <VramHeadroom />
              <PromptCacheRows />
              <HfTokenRow />
              <SuggestionsRows />
              <EmbeddingSelect />
              {(core.openLog || core.restart) && (
                <SettingRow label="Models service">
                  <div className="flex gap-1">
                    {core.openLog && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => run(async () => core.openLog?.(), "Couldn't open the log")}
                      >
                        Open log
                      </Button>
                    )}
                    {core.restart && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => run(async () => core.restart?.(), "Couldn't restart core")}
                      >
                        Restart
                      </Button>
                    )}
                  </div>
                </SettingRow>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
