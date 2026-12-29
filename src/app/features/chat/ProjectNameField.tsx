import { useEffect, useId, useRef, useState } from 'react'
import { coreApi } from '@app/core/coreApi'
import { useListProjectsQuery, useUpdateProjectMutation, type ProjectItem } from '@app/core/generated'
import { useAppDispatch } from '@app/store/hooks'
import { showMessage } from '@app/ui/messages'
import { refusedWith, showFailure } from './showFailure'

const inUse = 'There is already a project with this name.'

/** The field that renames a project, in its sidebar heading. */
export function ProjectNameField({
  project,
  className,
  onDone
}: {
  project: ProjectItem
  className: string
  /** `viaKey`: by Enter or Esc, so the focus goes back. */
  onDone(viaKey: boolean): void
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const projects = useListProjectsQuery().data?.projects
  const [updateProject] = useUpdateProjectMutation()
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const sending = useRef(false)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  function close(viaKey: boolean): void {
    if (done.current) return
    done.current = true
    onDone(viaKey)
  }

  function save(viaKey: boolean): void {
    if (done.current) return
    const name = input.current?.value.trim() ?? ''
    if (name === '' || name === project.name) return close(viaKey)
    const lower = name.toLowerCase()
    if (projects?.some((other) => other.id !== project.id && other.name.toLowerCase() === lower)) {
      if (viaKey) setError(inUse)
      else {
        close(false)
        showMessage({ text: inUse, error: true })
      }
      return
    }
    // Left while core is still asked: its answer decides which name shows.
    if (sending.current) {
      if (!viaKey) close(false)
      return
    }
    sending.current = true
    // Shown at once wherever the name is drawn, and put back if core refuses it.
    const patch = dispatch(
      coreApi.util.updateQueryData('listProjects', undefined, (draft) => {
        const item = draft.projects.find((other) => other.id === project.id)
        if (item) item.name = name
      })
    )
    updateProject({ id: project.id, body: { name } })
      .unwrap()
      .then(() => close(viaKey))
      .catch((failure: unknown) => {
        sending.current = false
        patch.undo()
        const taken = refusedWith(failure, 'project_exists')
        if (taken && viaKey && !done.current) return setError(inUse)
        close(viaKey)
        if (taken) return showMessage({ text: inUse, error: true })
        console.error('Could not rename the project', failure)
        showFailure(failure)
      })
    if (!viaKey) close(false)
  }

  return (
    <span className="relative flex min-w-0 flex-1">
      <input
        ref={input}
        aria-label="Project name"
        maxLength={80}
        defaultValue={project.name}
        aria-invalid={error !== null || undefined}
        aria-describedby={error === null ? undefined : errorId}
        onChange={() => setError(null)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            save(true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close(true)
          }
        }}
        onBlur={() => save(false)}
        className={className}
      />
      {error !== null && (
        // Over what is below, so nothing moves.
        <span
          id={errorId}
          role="alert"
          className="absolute top-full left-0 z-20 mt-1 max-w-full rounded-md bg-popover px-2 py-1 text-xs font-normal text-destructive shadow-md ring-1 ring-foreground/10 select-text"
        >
          {error}
        </span>
      )}
    </span>
  )
}
