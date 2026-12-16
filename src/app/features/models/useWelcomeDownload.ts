import { useRef, useState } from 'react'
import {
  useCancelDownloadMutation,
  usePauseDownloadMutation,
  useResumeDownloadMutation,
  useStartDownloadMutation
} from '@app/core/generated'
import type { DownloadItem, HardwareReport } from '@app/core/types'
import { usePlatform } from '@app/platform/usePlatform'
import { useCudaEngine } from './useCudaEngine'
import { useEngineSettings } from './useEngineSettings'
import { failureCode, failureReason } from './modelText'

/** The last call core refused: its sentence, and whether the models folder is the problem. */
export interface Refusal {
  reason: string
  folder: boolean
}

// The refusals a different folder can mend.
const folderCodes = new Set(['models_folder_unwritable', 'no_models_folder', 'not_enough_space'])

const moving = (item: DownloadItem | undefined): boolean =>
  item?.state === 'queued' || item?.state === 'downloading'

export interface WelcomeDownload {
  /** The faster engine's size when it comes along with the model; else 0. */
  engineBytes: number
  refusal: Refusal | null
  clearRefusal: () => void
  download: (id: string) => void
  pause: () => void
  resume: () => void
  cancel: () => void
  /** Shows the folder dialog; true clears the refusal, false changes nothing, a rejection becomes the refusal. */
  changeFolder: () => void
}

/** The calls the welcome page makes to core for its model and the engine that comes with it, and core's refusals. */
export function useWelcomeDownload(
  hardware: HardwareReport | null,
  model: DownloadItem | undefined,
  engine: DownloadItem | undefined
): WelcomeDownload {
  const { files } = usePlatform()
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [startDownload] = useStartDownloadMutation()
  const [pauseDownload] = usePauseDownloadMutation()
  const [resumeDownload] = useResumeDownloadMutation()
  const [cancelDownload] = useCancelDownloadMutation()
  const cuda = useCudaEngine()
  const { build } = useEngineSettings().value
  const starting = useRef(false)

  // The faster engine comes with the first model, for the one card it is built for.
  const withEngine =
    hardware?.gpu?.vendor === 'nvidia' &&
    cuda.status === 'none' &&
    !cuda.custom &&
    build !== 'bundled' &&
    cuda.bytes > 0

  // Rejections carry core's short reason ("not enough space"…); show it instead of failing silently.
  const act = (action: () => Promise<unknown>): Promise<void> => {
    setRefusal(null)
    return action().then(
      () => undefined,
      (error: unknown) => {
        const code = failureCode(error)
        setRefusal({ reason: failureReason(error), folder: code !== null && folderCodes.has(code) })
      }
    )
  }

  return {
    engineBytes: withEngine ? cuda.bytes : 0,
    refusal,
    clearRefusal: () => setRefusal(null),
    download: (id) => {
      // The button stays enabled so it keeps the focus; a second press waits for the first.
      if (starting.current) return
      starting.current = true
      const start = withEngine
        ? startDownload({ startDownload: { engine: 'cuda' } })
            .unwrap()
            // The engine is a bonus: when it is refused the model still downloads on the bundled one.
            .catch(() => undefined)
            .then(() => startDownload({ startDownload: { catalogId: id } }).unwrap())
        : startDownload({ startDownload: { catalogId: id } }).unwrap()
      void act(() => start).finally(() => {
        starting.current = false
      })
    },
    pause: () => {
      if (!model) return
      // One after the other, so the model doesn't start when the engine lets go.
      void act(async () => {
        if (moving(model)) await pauseDownload({ id: model.id }).unwrap()
        if (moving(engine)) await pauseDownload({ id: 'engine-cuda' }).unwrap()
      })
    },
    resume: () => {
      if (!model) return
      const engineStuck = engine?.state === 'paused' || engine?.state === 'error'
      void act(() =>
        Promise.all([
          resumeDownload({ id: model.id }).unwrap(),
          engineStuck ? resumeDownload({ id: 'engine-cuda' }).unwrap() : undefined
        ])
      )
    },
    cancel: () => {
      if (!model) return
      const engineActive =
        engine?.state === 'queued' ||
        engine?.state === 'downloading' ||
        engine?.state === 'verifying' ||
        engine?.state === 'paused'
      void act(() =>
        Promise.all([
          cancelDownload({ id: model.id }).unwrap(),
          engineActive ? cancelDownload({ id: 'engine-cuda' }).unwrap() : undefined
        ])
      )
    },
    changeFolder: () => {
      // Main shows the dialog and saves the choice in core; the new folder arrives through core's config.changed.
      files?.pick('modelsDir').then(
        (saved) => {
          if (saved) setRefusal(null)
        },
        // Choosing the folder failed: the folder is still the problem to mend.
        (error: unknown) => setRefusal({ reason: failureReason(error), folder: true })
      )
    }
  }
}
