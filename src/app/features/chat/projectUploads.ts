// The files on their way into projects. They live outside the project's page, so another page can be opened while they
// are read (decision 324): the store has what a row shows, a map in this module the files themselves.
import {
  createSlice,
  type PayloadAction,
  type ThunkAction,
  type UnknownAction,
  type WithSlice
} from '@reduxjs/toolkit'
import { attachmentsApi } from '@app/core/attachments'
import { coreApi } from '@app/core/coreApi'
import { coreEvent } from '@app/core/events'
import { useAppDispatch } from '@app/store/hooks'
import {
  rootReducer,
  type AppDispatch,
  type AppExtra,
  type AppStartListening,
  type RootState
} from '@app/store/store'
import { sendErrorMessage } from './composerMachine'
import { linkToDisk, readForUpload, recognizeBy, sizeError, type ReadFile } from './fileReading'
import { isImageFile } from './imageFile'

/** A file on its way into a project, or one that couldn't be added. */
export interface ProjectUpload {
  key: string
  name: string
  /** How far the text recognition is. */
  note?: string
  error?: string
  /** Core has it: the row goes with the first list that holds this file. */
  fileId?: string
}

type Thunk<T = void> = ThunkAction<T, RootState, AppExtra, UnknownAction>

const { listProjectFiles, removeProjectFile } = coreApi.endpoints
const noUploads: readonly ProjectUpload[] = []
const initialState: { byProject: Record<string, ProjectUpload[]> } = { byProject: {} }

const projectUploadsSlice = createSlice({
  name: 'projectUploads',
  initialState,
  reducers: {
    uploadsAdded(state, action: PayloadAction<{ projectId: string; uploads: ProjectUpload[] }>) {
      const { projectId, uploads } = action.payload
      state.byProject[projectId] = [...(state.byProject[projectId] ?? []), ...uploads]
    },
    uploadChanged(
      state,
      action: PayloadAction<{
        projectId: string
        key: string
        change: Pick<ProjectUpload, 'note' | 'error' | 'fileId'>
      }>
    ) {
      const { projectId, key, change } = action.payload
      const upload = state.byProject[projectId]?.find((item) => item.key === key)
      if (upload) Object.assign(upload, change)
    },
    uploadGone(state, action: PayloadAction<{ projectId: string; key: string }>) {
      const { projectId, key } = action.payload
      const uploads = state.byProject[projectId]
      if (uploads) state.byProject[projectId] = uploads.filter((item) => item.key !== key)
    }
  },
  extraReducers: (builder) => {
    builder.addCase(coreEvent, (state, action) => {
      if (action.payload.type === 'project.deleted') delete state.byProject[action.payload.data.projectId]
    })
    // In the same change as the list, so the file is never twice or missing on the page.
    builder.addMatcher(listProjectFiles.matchFulfilled, (state, action) => {
      const projectId = action.meta.arg.originalArgs.id
      const uploads = state.byProject[projectId]
      if (!uploads) return
      const ids = new Set(action.payload.files.map((file) => file.id))
      state.byProject[projectId] = uploads.filter(({ fileId }) => fileId === undefined || !ids.has(fileId))
    })
  }
})

declare module '@app/store/store' {
  interface LazySlices extends WithSlice<typeof projectUploadsSlice> {}
}

const { uploadsAdded, uploadChanged, uploadGone } = projectUploadsSlice.actions

export const selectProjectUploads = (state: RootState, projectId: string): readonly ProjectUpload[] =>
  state.projectUploads?.byProject[projectId] ?? noUploads

interface Job {
  projectId: string
  file: File
  stop: AbortController
  started: boolean
}

/** What the store can't hold, by upload; an upload that ended has none. */
const jobs = new Map<string, Job>()

/** Asks for the list anew; one that is on its way already may be from before the file was added. */
const reloadFiles =
  (projectId: string): Thunk<Promise<void>> =>
  async (dispatch, getState) => {
    const load = (forceRefetch: boolean): Promise<unknown> =>
      dispatch(listProjectFiles.initiate({ id: projectId }, { subscribe: false, forceRefetch }))
    if (listProjectFiles.select({ id: projectId })(getState()).status === 'pending') await load(false)
    await load(true)
  }

/** Removes a file from its project and, once core has answered, from the list; rejects when it couldn't. */
export const removeFromProject =
  (projectId: string, fileId: string): Thunk<Promise<void>> =>
  async (dispatch) => {
    await dispatch(removeProjectFile.initiate({ id: projectId, fileId }, { track: false })).unwrap()
    dispatch(
      coreApi.util.updateQueryData('listProjectFiles', { id: projectId }, (list) => {
        list.files = list.files.filter((file) => file.id !== fileId)
      })
    )
  }

/** Reads and uploads one file; its row then has an error, or goes. */
const upload =
  (key: string, { projectId, file, stop }: Job): Thunk<Promise<void>> =>
  async (dispatch, _getState, { platform }) => {
    const { signal } = stop
    const change = (change: Pick<ProjectUpload, 'note' | 'error' | 'fileId'>): void => {
      dispatch(uploadChanged({ projectId, key, change }))
    }
    const discard = (fileId: string): Promise<void> =>
      dispatch(removeFromProject(projectId, fileId)).catch((error: unknown) =>
        console.error('Could not remove a file that was stopped', error)
      )

    let read: ReadFile | string
    try {
      read = await readForUpload(file, {
        hashed: platform.files !== undefined,
        signal,
        recognize: recognizeBy((pages) =>
          dispatch(attachmentsApi.endpoints.recognizePages.initiate(pages, { track: false }))
        ),
        onPage: (done, of) => change({ note: `Page ${done} of ${of}` })
      })
      // A folder, or a file that is gone since, fails here; as an upload it would look as if core were away.
      if (typeof read !== 'string') await read.blob.slice(0, 1).arrayBuffer()
    } catch {
      read = "This file couldn't be read."
    }
    if (signal.aborted) return
    if (typeof read === 'string') return change({ error: read })

    const { blob, source, hash } = read
    let fileId: string
    try {
      const { addProjectFile } = attachmentsApi.endpoints
      const arg = { projectId, file: blob, name: file.name, source }
      fileId = (await dispatch(addProjectFile.initiate(arg, { track: false })).unwrap()).id
    } catch (error) {
      return change({ error: sendErrorMessage(error) })
    }
    if (signal.aborted) return discard(fileId)
    // Not awaited: nothing on the page waits for it.
    if (platform.files && hash) void linkToDisk(platform.files, fileId, file, hash)
    change({ fileId })
    await dispatch(reloadFiles(projectId))
    if (signal.aborted) return discard(fileId)
    // Still there when the list couldn't be loaded: the page says that.
    dispatch(uploadGone({ projectId, key }))
  }

/** Takes the project's files one after another, until none is left. */
const work =
  (projectId: string): Thunk<Promise<void>> =>
  async (dispatch, getState) => {
    for (;;) {
      const next = selectProjectUploads(getState(), projectId).find(({ key }) => jobs.has(key))
      const job = next && jobs.get(next.key)
      if (!job) return
      job.started = true
      await dispatch(upload(next.key, job))
      jobs.delete(next.key)
    }
  }

const isWorking = (projectId: string): boolean =>
  [...jobs.values()].some((job) => job.started && job.projectId === projectId)

const addFiles =
  (projectId: string, files: File[]): Thunk =>
  (dispatch, getState) => {
    const list = listProjectFiles.select({ id: projectId })(getState()).data
    const coming = selectProjectUploads(getState(), projectId).filter(({ error }) => error === undefined)
    const names = new Set([...(list?.files ?? []), ...coming].map(({ name }) => name.toLowerCase()))
    const refusal = (file: File): string | null => {
      if (isImageFile(file.name)) return "Images can't be added to a project."
      const tooLarge = sizeError(file)
      if (tooLarge !== null) return tooLarge
      if (names.has(file.name.toLowerCase())) {
        return 'This project already has a file with this name. Remove it first.'
      }
      // Without the list, core counts.
      if (list && names.size >= list.maxFiles) return `A project can have at most ${list.maxFiles} files.`
      return null
    }
    const uploads = files.map((file): ProjectUpload => {
      const added = { key: crypto.randomUUID(), name: file.name }
      const error = refusal(file)
      if (error !== null) return { ...added, error }
      names.add(file.name.toLowerCase())
      jobs.set(added.key, { projectId, file, stop: new AbortController(), started: false })
      return added
    })
    dispatch(uploadsAdded({ projectId, uploads }))
    if (!isWorking(projectId)) void dispatch(work(projectId))
  }

/** Ends the upload's reading. One that is uploading already can't be ended: `upload` removes what it added. */
function stopJob(key: string, job: Job): void {
  job.stop.abort()
  // A started one goes when `work` is through with it, so no second file is read beside it.
  if (!job.started) jobs.delete(key)
}

/** Adds the files one after another; goes on while another page is open. */
export function useProjectUploads(projectId: string): {
  add(files: File[]): void
  dismiss(key: string): void
} {
  const dispatch: AppDispatch = useAppDispatch()
  return {
    add(files) {
      if (files.length > 0) dispatch(addFiles(projectId, files))
    },
    dismiss(key) {
      const job = jobs.get(key)
      if (job) stopJob(key, job)
      dispatch(uploadGone({ projectId, key }))
    }
  }
}

export function registerProjectUploads(startListening: AppStartListening): void {
  projectUploadsSlice.injectInto(rootReducer)

  startListening({
    actionCreator: coreEvent,
    effect: ({ payload: event }) => {
      if (event.type !== 'project.deleted') return
      for (const [key, job] of jobs) if (job.projectId === event.data.projectId) stopJob(key, job)
    }
  })
}
