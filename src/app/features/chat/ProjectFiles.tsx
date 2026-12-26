import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { FileText, LoaderCircle, Plus, X } from 'lucide-react'
import { isCoreUnavailable } from '@app/core/baseQuery'
import { useListProjectFilesQuery, type ProjectFile } from '@app/core/generated'
import { projectPanelKey, useShowFile } from '@app/features/panel'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { Hint } from '@app/ui/Hint'
import { SettingGroup } from '@app/ui/SettingGroup'
import { sendErrorMessage } from './composerMachine'
import {
  removeFromProject,
  selectProjectUploads,
  useProjectUploads,
  type ProjectUpload
} from './projectUploads'

/** Where the focus was in an element that went with it. */
interface LostFocus {
  /** The row's place in the list; none for what isn't a row. */
  index?: number
  /** A file on its way: it may be in the list now, as another row. */
  coming?: string
}
type OnFocusLost = (from: LostFocus) => void

/** Calls back when the element goes away with the focus in it; also when `coming` changes, for the same button then. */
function useFocusLost<T extends HTMLElement>(
  onLost: OnFocusLost,
  coming?: string
): React.RefObject<T | null> {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const element = ref.current
    return () => {
      // React runs this before it takes the element out of the page.
      if (!element?.contains(document.activeElement)) return
      const index = element.matches('li') ? [...(element.parentElement?.children ?? [])].indexOf(element) : -1
      onLost({ index: index < 0 ? undefined : index, coming })
    }
  }, [onLost, coming])
  return ref
}

const rowClass =
  'group/file relative -mx-2.5 flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] hover:bg-hover-fill has-[[data-open]:focus-visible]:bg-focus-fill'
const iconClass = 'size-4 shrink-0 text-muted-foreground'
const endClass = 'ml-auto shrink-0 text-[12.5px] text-muted-foreground tabular-nums'

/** The button at a row's end. It keeps its room while it is hidden, so the texts before it stand on one edge. */
function EndButton({
  label,
  name,
  quiet,
  onClick
}: {
  label: string
  name: string
  /** Shown only under the pointer and with the focus. */
  quiet?: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <Hint label={label}>
      <button
        type="button"
        aria-label={`${label} ${name}`}
        onClick={onClick}
        className={cn(
          'relative z-1 -mr-1 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden',
          quiet && 'opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100'
        )}
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </Hint>
  )
}

function RowError({ children }: { children: string }): React.JSX.Element {
  return (
    // Over the name's button, which fills the row, so it can be selected.
    <span role="alert" className="relative z-1 text-xs text-destructive select-text">
      {children}
    </span>
  )
}

/** A file on its way, or one that couldn't be added. */
function UploadRow({
  upload: { name, note, error },
  onDismiss,
  onFocusLost
}: {
  upload: ProjectUpload
  onDismiss(): void
  onFocusLost: OnFocusLost
}): React.JSX.Element {
  const row = useFocusLost<HTMLLIElement>(onFocusLost, error === undefined ? name : undefined)
  const failed = error !== undefined
  return (
    <li ref={row} className={cn(rowClass, failed && 'py-1.5')}>
      {failed ? (
        <FileText aria-hidden className={iconClass} />
      ) : (
        <LoaderCircle aria-hidden className={cn(iconClass, 'motion-safe:animate-spin')} />
      )}
      <span className="flex min-w-0 flex-col">
        <span title={name} className="fade-cut">
          {name}
        </span>
        {failed && <RowError>{error}</RowError>}
      </span>
      {failed ? <span className="ml-auto" /> : <span className={endClass}>{note ?? 'Reading…'}</span>}
      <EndButton label={failed ? 'Dismiss' : 'Stop adding'} name={name} onClick={onDismiss} />
    </li>
  )
}

function indexText({ index }: ProjectFile): string | null {
  if (!index) return null
  if (index.state === 'failed') return 'Found by its words only'
  if (index.state === 'waiting') return 'Waiting'
  const { done = 0, total = 0 } = index
  return `Indexing ${total > 0 ? Math.floor((done * 100) / total) : 0}%`
}

function FileRow({
  projectId,
  file,
  onFocusLost
}: {
  projectId: string
  file: ProjectFile
  onFocusLost: OnFocusLost
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const showFile = useShowFile(projectPanelKey(projectId))
  const row = useFocusLost<HTMLLIElement>(onFocusLost)
  const removing = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const state = indexText(file)

  function remove(): void {
    if (removing.current) return
    removing.current = true
    setError(null)
    dispatch(removeFromProject(projectId, file.id))
      .catch((error: unknown) => setError(sendErrorMessage(error)))
      .finally(() => {
        removing.current = false
      })
  }

  return (
    <li ref={row} className={cn(rowClass, error !== null && 'py-1.5')}>
      <FileText aria-hidden className={iconClass} />
      <span className="flex min-w-0 flex-col">
        <button
          type="button"
          data-open=""
          title={file.name}
          aria-label={`Open ${file.name}`}
          onClick={(event) => showFile(file, null, event.currentTarget)}
          // The whole row opens the file.
          className="text-left outline-hidden after:absolute after:inset-0"
        >
          <span className="block fade-cut">{file.name}</span>
        </button>
        {error !== null && <RowError>{error}</RowError>}
      </span>
      <span className={cn(endClass, file.index?.state === 'failed' && 'text-xs text-warning')}>{state}</span>
      <EndButton label="Remove" name={file.name} quiet onClick={remove} />
    </li>
  )
}

function LoadFailed({
  onRetry,
  onFocusLost
}: {
  onRetry(): void
  onFocusLost: OnFocusLost
}): React.JSX.Element {
  const line = useFocusLost<HTMLDivElement>(onFocusLost)
  return (
    <div ref={line} className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground">
      <p role="alert">Files couldn&apos;t be loaded</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

/** A project's files, those on their way first. Nothing is drawn while they load. */
export function ProjectFiles({ projectId }: { projectId: string }): React.JSX.Element | null {
  const { data, error, refetch } = useListProjectFilesQuery({ id: projectId })
  const uploads = useAppSelector((state) => selectProjectUploads(state, projectId))
  const { add, dismiss } = useProjectUploads(projectId)
  const picker = useRef<HTMLInputElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const lost = useRef<LostFocus | null>(null)
  const onFocusLost = useCallback<OnFocusLost>((from) => {
    lost.current = from
  }, [])
  const files = data?.files ?? []
  // Before core is there nothing has failed yet. The error stays while the list is asked for again.
  const failed = error !== undefined && !isCoreUnavailable(error)
  const full = data !== undefined && files.length >= data.maxFiles

  // The row that had the focus is gone: its file's own row now, else the row in its place, else the one before.
  useLayoutEffect(() => {
    const from = lost.current
    if (from === null) return
    lost.current = null
    const rows = [...(list.current?.children ?? [])]
    const added = from.coming === undefined ? -1 : files.findIndex((file) => file.name === from.coming)
    if (added >= 0) {
      rows[uploads.length + added]?.querySelector('button')?.focus()
      return
    }
    const next = from.index === undefined ? undefined : (rows[from.index] ?? rows.at(-1))
    const target = next ? [...next.querySelectorAll('button')].at(-1) : addButton.current
    target?.focus()
  })

  if (data === undefined && !failed && uploads.length === 0) return null

  return (
    <SettingGroup
      title="Files"
      action={
        <>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              add(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          <Button
            ref={addButton}
            variant="ghost"
            size="sm"
            disabled={full || failed}
            onClick={() => picker.current?.click()}
          >
            <Plus aria-hidden />
            Add files
          </Button>
        </>
      }
    >
      {full && (
        <p className="pb-1.5 text-[12.5px] text-muted-foreground">
          This project has {data.maxFiles} files, the most it can hold. Remove one to add another.
        </p>
      )}
      {failed && <LoadFailed onRetry={() => void refetch()} onFocusLost={onFocusLost} />}
      {uploads.length + files.length > 0 ? (
        <ul ref={list}>
          {uploads.map((upload) => (
            <UploadRow
              key={upload.key}
              upload={upload}
              onDismiss={() => dismiss(upload.key)}
              onFocusLost={onFocusLost}
            />
          ))}
          {files.map((file) => (
            <FileRow key={file.id} projectId={projectId} file={file} onFocusLost={onFocusLost} />
          ))}
        </ul>
      ) : (
        !failed && (
          <p className="py-2 text-[13px] text-muted-foreground">
            Answers in this project use the parts of these files that match the message. Add PDFs or text
            files, or drop them here.
          </p>
        )
      )}
    </SettingGroup>
  )
}
