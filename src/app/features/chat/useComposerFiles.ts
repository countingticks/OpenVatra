import { useEffect, useRef, useState } from 'react'
import { useRecognizePagesMutation, useUploadAttachmentMutation } from '@app/core/attachments'
import { useDeleteAttachmentMutation, type Attachment } from '@app/core/generated'
import { sha256 } from '@app/lib/sha256'
import { usePlatform } from '@app/platform/usePlatform'
import { sendErrorMessage } from './composerMachine'
import { isImageFile, prepareImage } from './imageFile'
import { readPdfText } from './pdfText'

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
const MAX_BYTES = 20 * 1024 * 1024
// A PDF is attached as its text, so its limit is its own: the file itself never goes to core.
const MAX_PDF_BYTES = 100 * 1024 * 1024

const isPdf = (file: File): boolean => /\.pdf$/i.test(file.name)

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

  /** Tells core where the file is on disk, so it can be opened again later. Without it the file still attaches. */
  async function link(id: string, file: File, hash: () => Promise<string>): Promise<void> {
    if (!platformFiles) return
    try {
      await platformFiles.linkSource(id, file, await hash())
    } catch (error) {
      console.error('Could not link an attached file to its place on disk', error)
    }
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
      if (!isPdf(file)) {
        const attachment = await upload({ file, name: file.name, ...chat }).unwrap()
        return { attachment, hash: async () => sha256(await file.arrayBuffer()) }
      }
      const stop = new AbortController()
      readings.current.set(fileKey, { chat: forKey, stop })
      const data = await file.arrayBuffer()
      // Before the read: pdf.js moves the buffer to its worker and leaves it empty. A failure waits for `link`.
      const hash = platformFiles ? sha256(data) : undefined
      await hash?.catch(() => undefined)
      const pdf = await readPdfText(data, {
        signal: stop.signal,
        recognize: (pages, language, signal) => {
          const call = recognizePages({ pages, language })
          signal?.addEventListener('abort', () => call.abort(), { once: true })
          return call.unwrap()
        },
        onPage: (done, of) => setNote(fileKey, `Page ${done} of ${of}`)
      })
      readings.current.delete(fileKey)
      if (!pdf.ok) return pdf.error
      // Stopped after the last page was read: still nothing to upload.
      if (stop.signal.aborted) return 'Stopped.'
      const text = new Blob([pdf.text], { type: 'text/plain;charset=utf-8' })
      const attachment = await upload({ file: text, name: file.name, source: 'pdf', ...chat }).unwrap()
      return { attachment, hash: hash && (() => hash), warning: pdf.warning }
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
        if (hash) void link(attachment.id, file, hash)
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
        if (next.filter((c) => c.status !== 'error').length >= MAX_FILES) {
          next.push({ ...chip, status: 'error', error: `A message can have at most ${MAX_FILES} files.` })
        } else if (isPdf(file) && file.size > MAX_PDF_BYTES) {
          next.push({ ...chip, status: 'error', error: 'This PDF is too large to attach (at most 100 MB).' })
        } else if (!isPdf(file) && file.size > MAX_BYTES) {
          next.push({ ...chip, status: 'error', error: 'This file is too large to attach (at most 20 MB).' })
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
