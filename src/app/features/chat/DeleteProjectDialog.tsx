import { useRef, useState } from 'react'
import {
  useDeleteProjectMutation,
  useListChatsQuery,
  useListProjectFilesQuery,
  type ProjectItem
} from '@app/core/generated'
import { Button } from '@app/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@app/ui/dialog'
import { sendErrorMessage } from './composerMachine'

/** The middle sentence names only what there is; nothing to name, no sentence. */
function losses(chats: number, instructions: boolean, files: boolean): string {
  const names = [
    ...(chats === 0 ? [] : [chats === 1 ? 'chat' : `${chats} chats`]),
    ...(instructions ? ['instructions'] : []),
    ...(files ? ['files'] : [])
  ]
  if (names.length === 0) return ''
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const one = names.length === 1 && chats === 1
  return ` Its ${list} ${one ? 'is' : 'are'} deleted too.`
}

/** Its own component, so each opening starts without an error. */
function Body({
  project,
  cancel,
  onDeleted
}: {
  project: ProjectItem
  cancel: React.RefObject<HTMLButtonElement | null>
  onDeleted(): void
}): React.JSX.Element {
  const [deleteProject, { isLoading }] = useDeleteProjectMutation()
  const chats = useListChatsQuery({}).data?.chats
  const files = useListProjectFilesQuery({ id: project.id }).data?.files
  const [error, setError] = useState<string | null>(null)
  // What was said when Delete was pressed: the chats go one by one, and the sentence mustn't count down.
  const [frozen, setFrozen] = useState<string | null>(null)
  const count = chats?.filter((chat) => chat.projectId === project.id).length ?? 0
  const sentence = frozen ?? losses(count, project.instructions !== '', (files?.length ?? 0) > 0)

  async function remove(): Promise<void> {
    setError(null)
    setFrozen(sentence)
    try {
      await deleteProject({ id: project.id }).unwrap()
      onDeleted()
    } catch (failure) {
      setFrozen(null)
      setError(sendErrorMessage(failure))
    }
  }

  return (
    <>
      <DialogTitle>Delete project</DialogTitle>
      <DialogDescription className="wrap-anywhere">
        Are you sure you want to delete “{project.name}”?{sentence} This can&apos;t be undone.
      </DialogDescription>
      {error !== null && (
        <p role="alert" className="text-xs text-destructive select-text">
          {error}
        </p>
      )}
      <DialogFooter className="mx-0 mb-0 border-t-0 bg-transparent p-0">
        <DialogClose ref={cancel} render={<Button variant="outline" />}>
          Cancel
        </DialogClose>
        <Button
          variant="destructive"
          className="bg-destructive text-white hover:bg-destructive/90 focus-visible:bg-[color-mix(in_oklch,var(--destructive),black_25%)] dark:bg-destructive/60 dark:focus-visible:bg-destructive/40"
          disabled={isLoading}
          onClick={() => void remove()}
        >
          Delete
        </Button>
      </DialogFooter>
    </>
  )
}

/** Asks before a project goes for good, with all that is in it; Cancel has focus. */
export function DeleteProjectDialog({
  project,
  open,
  onOpenChange,
  focusAfterDelete
}: {
  /** Kept while the dialog closes. */
  project: ProjectItem | null
  open: boolean
  onOpenChange(open: boolean): void
  /** Where the focus goes once the project is deleted; default: where the dialog would put it. */
  focusAfterDelete?(): HTMLElement | null
}): React.JSX.Element {
  const cancel = useRef<HTMLButtonElement>(null)
  const deleted = useRef(false)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen) deleted.current = false
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={cancel}
        finalFocus={() => (deleted.current ? (focusAfterDelete?.() ?? true) : true)}
        className="sm:max-w-[400px]"
      >
        {project !== null && (
          <Body
            key={project.id}
            project={project}
            cancel={cancel}
            onDeleted={() => {
              deleted.current = true
              onOpenChange(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
