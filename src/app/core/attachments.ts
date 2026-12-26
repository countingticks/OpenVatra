// The multipart routes: openapi cannot describe a file part, so the generated client has no endpoint for them.
import type { Attachment, ProjectFile } from './generated'
import { coreApi } from './coreApi'

export interface ProjectFileArg {
  projectId: string
  file: Blob
  /** The file's name as the user sees it; sent as the part's filename. */
  name: string
  source?: 'pdf'
}

export interface UploadArg {
  file: Blob
  /** The file's name as the user sees it; sent as the part's filename. */
  name: string
  chatId?: string
  source?: 'pdf'
}

/** What core read from page images; declared here, as the generated client leaves this route out. */
export interface RecognizedPages {
  texts: string[]
  language: string
  /** Positions in `texts` of pages whose text may be wrong or incomplete. */
  unsure: number[]
}

// Not FileReader: the answer's Blob is the platform's own, which that reader refuses in tests.
async function readDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${blob.type};base64,${btoa(binary)}`
}

export const attachmentsApi = coreApi.injectEndpoints({
  endpoints: (build) => ({
    uploadAttachment: build.mutation<Attachment, UploadArg>({
      query: ({ file, name, chatId, source }) => {
        const body = new FormData()
        body.append('file', file, name)
        if (chatId !== undefined) body.append('chatId', chatId)
        if (source !== undefined) body.append('source', source)
        return { url: '/api/attachments', method: 'POST', body }
      },
      invalidatesTags: []
    }),
    // The list is asked for by whoever adds the file, who waits for it.
    addProjectFile: build.mutation<ProjectFile, ProjectFileArg>({
      query: ({ projectId, file, name, source }) => {
        const body = new FormData()
        body.append('file', file, name)
        if (source !== undefined) body.append('source', source)
        return { url: `/api/projects/${encodeURIComponent(projectId)}/files`, method: 'POST', body }
      },
      invalidatesTags: []
    }),
    recognizePages: build.mutation<RecognizedPages, { pages: Blob[]; language?: string }>({
      query: ({ pages, language }) => {
        const body = new FormData()
        pages.forEach((page, i) => body.append('file', page, `page-${i + 1}.jpg`))
        if (language) body.append('language', language)
        return { url: '/api/attachments/ocr', method: 'POST', body }
      },
      invalidatesTags: []
    }),
    // The text the model reads, as core extracted it; the generated client would parse it as JSON.
    attachmentText: build.query<string, { id: string }>({
      query: ({ id }) => ({
        url: `/api/attachments/${encodeURIComponent(id)}/content`,
        responseHandler: 'text'
      }),
      providesTags: []
    }),
    // An image's bytes (or its small thumbnail) as a data: URL, which the strict CSP allows in an img.
    attachmentImage: build.query<string, { id: string; thumb: boolean }>({
      query: ({ id, thumb }) => ({
        url: `/api/attachments/${encodeURIComponent(id)}/content${thumb ? '?thumb=1' : ''}`,
        responseHandler: async (response) =>
          response.ok ? readDataUrl(await response.blob()) : response.json().catch(() => undefined)
      }),
      providesTags: []
    })
  })
})

export const {
  useUploadAttachmentMutation,
  useRecognizePagesMutation,
  useAttachmentTextQuery,
  useAttachmentImageQuery
} = attachmentsApi
