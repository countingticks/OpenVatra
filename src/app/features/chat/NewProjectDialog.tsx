import { useEffect, useId, useRef, useState } from 'react'
import { useCreateProjectMutation, type ProjectItem } from '@app/core/generated'
import { Button } from '@app/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle } from '@app/ui/dialog'
import { Label } from '@app/ui/label'
import { sendErrorMessage } from './composerMachine'

const maxNameLength = 80

function createErrorMessage(error: unknown): string {
  const nameInUse = typeof error === 'object' && error !== null && 'status' in error && error.status === 409
  return nameInUse ? 'There is already a project with this name.' : sendErrorMessage(error)
}

/** Its own component, so each opening starts with an empty name. */
function Form({
  field,
  onDone
}: {
  field: React.RefObject<HTMLInputElement | null>
  onDone(project: ProjectItem): void
}): React.JSX.Element {
  const [createProject, { isLoading: sending }] = useCreateProjectMutation()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const fieldId = useId()
  const errorId = useId()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const trimmed = name.trim()

  async function create(): Promise<void> {
    if (trimmed === '' || sending) return
    setError(null)
    try {
      const { project } = await createProject({ createProject: { name: trimmed } }).unwrap()
      // Cancelled meanwhile: the project is in the sidebar, but nothing opens it.
      if (mounted.current) onDone(project)
    } catch (failure) {
      setError(createErrorMessage(failure))
      field.current?.focus()
    }
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void create()
      }}
    >
      <DialogTitle>New project</DialogTitle>
      <div className="grid gap-2">
        <Label htmlFor={fieldId} className="text-[13px]">
          Name
        </Label>
        <input
          ref={field}
          id={fieldId}
          type="text"
          autoComplete="off"
          placeholder="Name"
          maxLength={maxNameLength}
          value={name}
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
          className="h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring aria-invalid:border-destructive"
        />
        {error !== null && (
          <p id={errorId} role="alert" className="text-xs text-destructive select-text">
            {error}
          </p>
        )}
      </div>
      <DialogFooter className="mx-0 mb-0 border-t-0 bg-transparent p-0">
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={trimmed === '' || sending}>
          Create
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Asks for a new project's name and has core make it. */
export function NewProjectDialog({
  open,
  onOpenChange,
  onCreated
}: {
  open: boolean
  onOpenChange(open: boolean): void
  /** Once core has made it, the dialog has closed and the focus is back, so that it can go elsewhere from here. */
  onCreated(project: ProjectItem): void
}): React.JSX.Element {
  const field = useRef<HTMLInputElement>(null)
  const created = useRef<ProjectItem | null>(null)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        // The end of the opening may come when core has made the project already: it must not be forgotten then.
        if (isOpen) return
        const project = created.current
        created.current = null
        // The closing dialog hands the focus back in a microtask, after this.
        if (project !== null) setTimeout(() => onCreated(project))
      }}
    >
      <DialogContent showCloseButton={false} initialFocus={field} className="sm:max-w-[400px]">
        <Form
          field={field}
          onDone={(project) => {
            created.current = project
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
