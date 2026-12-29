import { useId, useState } from 'react'
import { isCoreUnavailable } from '@app/core/baseQuery'
import { useListProjectsQuery, useUpdateProjectMutation, type ProjectItem } from '@app/core/generated'
import { projectPanelKey } from '@app/features/panel'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Button } from '@app/ui/button'
import { InstructionsField } from '@app/ui/InstructionsField'
import { OverlayScroll } from '@app/ui/OverlayScroll'
import { SettingGroup } from '@app/ui/SettingGroup'
import { DropFrame } from './DropFrame'
import { ProjectFiles } from './ProjectFiles'
import { useProjectUploads } from './projectUploads'
import { TitleRow } from './TitleRow'

function Instructions({ project }: { project: ProjectItem }): React.JSX.Element {
  const id = useId()
  const hintId = useId()
  const [updateProject] = useUpdateProjectMutation()
  const [failed, setFailed] = useState(false)

  function save(instructions: string): void {
    setFailed(false)
    updateProject({ id: project.id, body: { instructions } })
      .unwrap()
      .catch((error: unknown) => {
        setFailed(true)
        console.error('Could not save the instructions', error)
      })
  }

  return (
    <SettingGroup
      title="Instructions"
      action={
        <p id={hintId} className="text-[12.5px] text-muted-foreground">
          Added to every chat in this project
        </p>
      }
    >
      <label htmlFor={id} className="sr-only">
        Instructions
      </label>
      {/* The group takes the bottom border off its last child, which would be the box itself. */}
      <div>
        <InstructionsField id={id} value={project.instructions} describedBy={hintId} onCommit={save} />
      </div>
      {failed && (
        <p role="alert" className="mt-1 text-xs text-destructive select-text">
          Couldn&apos;t save. Try again.
        </p>
      )}
    </SettingGroup>
  )
}

/** A project's own page: its instructions and files. Nothing is drawn while core's list loads. */
export function ProjectPage({ projectId }: { projectId: string }): React.JSX.Element {
  const dispatch = useAppDispatch()
  const projects = useListProjectsQuery()
  const { add } = useProjectUploads(projectId)
  const panel = projectPanelKey(projectId)
  const project = projects.data?.projects.find((item) => item.id === projectId)
  // Kept: while it is asked again, the sentence and its button stay, and the focus with them.
  const [failed, setFailed] = useState(false)
  if (!failed && projects.isError && !isCoreUnavailable(projects.error)) setFailed(true)

  if (project === undefined) {
    // One made a moment ago may be in the list that is on its way. Before core is there, nothing has failed yet.
    const settled =
      (failed && projects.data === undefined) || (!projects.isFetching && !isCoreUnavailable(projects.error))
    return (
      <div className="flex h-full flex-col">
        <TitleRow panel={panel} />
        {settled && (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 px-7 text-muted-foreground">
            {projects.data === undefined ? (
              <>
                <p>Projects couldn&apos;t be loaded</p>
                <Button variant="outline" onClick={() => void projects.refetch()}>
                  Try again
                </Button>
              </>
            ) : (
              <>
                <p>This project doesn&apos;t exist anymore.</p>
                <Button variant="outline" onClick={() => dispatch(navigated({ tab: 'chat' }))}>
                  New chat
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <DropFrame
      label="Drop files to add them to this project"
      onDrop={add}
      className="relative flex h-full flex-col"
    >
      <TitleRow panel={panel}>
        <h1 title={project.name} className="min-w-0 fade-cut text-sm font-medium">
          {project.name}
        </h1>
      </TitleRow>
      <OverlayScroll className="min-h-0 flex-1" viewport={{ className: 'h-full px-7 pt-3 pb-12' }}>
        <div className="mx-auto max-w-[720px]">
          <Instructions key={project.id} project={project} />
          <ProjectFiles projectId={projectId} />
        </div>
      </OverlayScroll>
    </DropFrame>
  )
}
