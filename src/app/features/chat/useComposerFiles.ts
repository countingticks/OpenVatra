import { useEffect, useRef, useState } from 'react'
import { useRecognizePagesMutation, useUploadAttachmentMutation } from '@app/core/attachments'
import { useDeleteAttachmentMutation, type Attachment } from '@app/core/generated'
import { usePlatform } from '@app/platform/usePlatform'
import { sendErrorMessage } from './composerMachine'
import { linkToDisk, readForUpload, recognizeBy, sizeError } from './fileReading'
import { isImageFile, prepareImage } from './imageFile'

export interface ComposerFile {
  /** React key, stable for the chip's life. */
  key: string
  name: string
  size: number
  /** An image chip: known from the name while uploading, from the attachment once done. */
  image: boolean
  status: 'uploading' | 'done' | 'error'
  /** status 'done' */
  attachment?: Attachment
  /** status 'error' */
  error?: string
  /** status 'uploading': how far the text recognition is. */
  note?: string
  /** status 'done': what of the file wasn't read. */
  warning?: string
}

const MAX_FILES = 10

const storeKey = (chatId: string | undefined): string => `chat.attachments:${chatId || 'new'}`

function isAttachment(item: unknown): item is Attachment {
  if (typeof item !== 'object' || item === null) return false
  const a = item as Record<string, unknown>
  return (
    typeof a.id === 'string' &&
    typeof a.name === 'string' &&
    typeof a.mime === 'string' &&
    typeof a.size === 'number' &&
    typeof a.tokens === 'number' &&
    (a.kind === 'text' || a.kind === 'image')
  )
}

/** A stored value that is not a list of attachments reads as none. */
function parseAttachments(raw: string | null): Attachment[] {
  if (raw === null) return []
  try {
    const list: unknown = JSON.parse(raw)
    return Array.isArray(list) && list.every(isAttachment) ? list : []
  } catch {
    return []
  }
}

const doneChip = (attachment: Attachment): ComposerFile => ({
  key: crypto.randomUUID(),
  name: attachment.name,
  size: attachment.size,
  image: attachment.kind === 'image',
  status: 'done',
  attachment
})

interface Uploaded {
  attachment: Attachment
  /** The SHA-256 of the picked file's bytes; none for an image, which isn't linked to its place on disk. */
  hash?: () => Promise<string>
  /** What of a PDF wasn't read. */
  warning?: string
}

interface Shown {
  /** The storage key of the chat the chips belong to. */
  key: string
  files: ComposerFile[]
}

/**
 * The chips of the message box for one chat: each file uploads as soon as it is added, the done ones are kept in
 * storage per chat (like the draft), and `settled` gives the ids a send needs once every upload has finished.
 */
export function useComposerFiles(chatId: string | undefined): {
  files: ComposerFile[]
  add(files: File[]): void
  remove(key: string): void
  fill(forChatId: string | undefined, attachments: Attachment[]): void
  settled(): Promise<Attachment[]>
  clear(forChatId: string | undefined): void
} {
  const { storage, files: platformFiles } = usePlatform()
  const [upload] = useUploadAttachmentMutation()
  const [recognizePages] = useRecognizePagesMutation()
  const [deleteAttachment] = useDeleteAttachmentMutation()
  // Chips removed while still uploading: their upload is deleted once it answers.
  const removed = useRef(new Set<string>())
  const key = storeKey(chatId)
  const [shown, setShown] = useState<Shown>(() => ({
    key,
    files: parseAttachments(storage.get(key)).map(doneChip)
  }))
  // The PDFs being read, by chip.
  const readings = useRef(new Map<string, { chat: string; stop: AbortController }>())
  // The list as of the last change, read by uploads that finish later and by `settled`.
  const latest = useRef(shown)
  // Uploads still running, per chat.
  const pending = useRef(new Map<string, Set<Promise<void>>>())

  // Another chat: its stored chips. Done while rendering, so the old chips never show there.
  let current = shown
  if (shown.key !== key) {
    current = { key, files: parseAttachments(storage.get(key)).map(doneChip) }
    setShown(current)
  }
  useEffect(() => {
    latest.current = current
  })

  // Another chat in the same box: what the chat before is reading would be dropped. No cleanup on purpose: the box
  // going away leaves the reading running, and its result is stored.
  useEffect(() => {
    for (const reading of readings.current.values()) if (reading.chat !== key) reading.stop.abort()
  }, [key])

  function show(files: ComposerFile[]): void {
    latest.current = { key: latest.current.key, files }
    setShown(latest.current)
  }

  /** Replaces the shown chat's chips, and stores the done ones at once. */
  function commit(files: ComposerFile[]): void {
    show(files)
    const done = files.flatMap((file) => (file.attachment ? [file.attachment] : []))
    storage.set(latest.current.key, done.length === 0 ? null : JSON.stringify(done))
  }

  const patch = (fileKey: string, forKey: string, change: Partial<ComposerFile>): void => {
    // A chat no longer shown drops the result (its upload stays in core's pending area); a removed chip ignores it.
    if (latest.current.key !== forKey) return
    if (!latest.current.files.some((file) => file.key === fileKey)) return
    commit(latest.current.files.map((file) => (file.key === fileKey ? { ...file, ...change } : file)))
  }

  /** Not stored: a box that is gone must not write its old list over a newer one. */
  function setNote(fileKey: string, note: string): void {
    // Chip keys are unique, so a chat no longer shown has none that matches.
    if (!latest.current.files.some((file) => file.key === fileKey)) return
    show(latest.current.files.map((file) => (file.key === fileKey ? { ...file, note } : file)))
  }

  function start(file: File, fileKey: string): void {
    const forKey = latest.current.key
    const send = async (): Promise<Uploaded | string> => {
      const chat = chatId ? { chatId } : {}
      if (isImageFile(file.name)) {
        const image = await prepareImage(file)
        if (!image.ok) return image.error
        return { attachment: await upload({ file: image.blob, name: file.name, ...chat }).unwrap() }
      }
      const stop = new AbortController()
      readings.current.set(fileKey, { chat: forKey, stop })
      const read = await readForUpload(file, {
        hashed: platformFiles !== undefined,
        signal: stop.signal,
        recognize: recognizeBy(recognizePages),
        onPage: (done, of) => setNote(fileKey, `Page ${done} of ${of}`)
      }).finally(() => readings.current.delete(fileKey))
      if (typeof read === 'string') return read
      const { blob, source, hash, warning } = read
      const attachment = await upload({ file: blob, name: file.name, source, ...chat }).unwrap()
      return { attachment, hash, warning }
    }
    const run = send().then(
      (result) => {
        if (typeof result === 'string') {
          removed.current.delete(fileKey)
          patch(fileKey, forKey, { status: 'error', error: result, note: undefined })
          return
        }
        const { attachment, hash, warning } = result
        if (removed.current.delete(fileKey)) {
          // Fire and forget: a refused or failed delete leaves the file to the 24 h cleanup.
          void deleteAttachment({ id: attachment.id })
          return
        }
        const done = { status: 'done' as const, attachment, size: attachment.size, warning }
        patch(fileKey, forKey, { ...done, error: undefined, note: undefined })
        // Not awaited: neither the chip nor a send waits for it.
        if (platformFiles && hash) void linkToDisk(platformFiles, attachment.id, file, hash)
      },
      (error: unknown) => {
        removed.current.delete(fileKey)
        patch(fileKey, forKey, { status: 'error', error: sendErrorMessage(error), note: undefined })
      }
    )
    const set = pending.current.get(forKey) ?? new Set<Promise<void>>()
    pending.current.set(forKey, set)
    set.add(run)
    void run.then(() => set.delete(run))
  }

  return {
    files: current.files,
    add(added) {
      const next = [...latest.current.files]
      const uploads: { file: File; key: string }[] = []
      for (const file of added) {
        const chip: ComposerFile = {
          key: crypto.randomUUID(),
          name: file.name,
          size: file.size,
          image: isImageFile(file.name),
          status: 'uploading'
        }
        const error =
          next.filter((c) => c.status !== 'error').length >= MAX_FILES
            ? `A message can have at most ${MAX_FILES} files.`
            : sizeError(file)
        if (error !== null) {
          next.push({ ...chip, status: 'error', error })
        } else {
          next.push(chip)
          uploads.push({ file, key: chip.key })
        }
      }
      commit(next)
      uploads.forEach((u) => start(u.file, u.key))
    },
    remove(fileKey) {
      const chip = latest.current.files.find((file) => file.key === fileKey)
      if (chip?.attachment) void deleteAttachment({ id: chip.attachment.id })
      else if (chip?.status === 'uploading') removed.current.add(fileKey)
      readings.current.get(fileKey)?.stop.abort()
      commit(latest.current.files.filter((file) => file.key !== fileKey))
    },
    fill(forChatId, attachments) {
      const forKey = storeKey(forChatId)
      if (forKey !== latest.current.key) {
        storage.set(forKey, attachments.length === 0 ? null : JSON.stringify(attachments))
        return
      }
      commit(attachments.map(doneChip))
    },
    async settled() {
      const forKey = latest.current.key
      for (;;) {
        const running = pending.current.get(forKey)
        if (!running || running.size === 0) break
        await Promise.all([...running])
      }
      return latest.current.files.flatMap((file) => (file.attachment ? [file.attachment] : []))
    },
    clear(forChatId) {
      const forKey = storeKey(forChatId)
      if (forKey !== latest.current.key) {
        storage.set(forKey, null)
        return
      }
      commit([])
    }
  }
}
