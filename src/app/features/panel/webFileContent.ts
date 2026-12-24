/** More would hold up the window while it is laid out. */
export const maxTextBytes = 5 * 1024 * 1024

export type WebFileContent =
  { kind: 'pdf' } | { kind: 'text'; text: string } | { kind: 'large' } | { kind: 'other' }

/** What a file is by its bytes: what the site calls it and says of its type can be wrong. */
export function webFileContent(data: ArrayBuffer): WebFileContent {
  const bytes = new Uint8Array(data)
  // A PDF may have something in front, as other readers allow.
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) return { kind: 'pdf' }
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
  if (!utf16 && bytes.some(isBinary)) return { kind: 'other' }
  if (bytes.length > maxTextBytes) return { kind: 'large' }
  if (utf16) return { kind: 'text', text: decode(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be', bytes) }
  try {
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  } catch {
    return { kind: 'text', text: decode('windows-1252', bytes) }
  }
}

const decode = (encoding: string, bytes: Uint8Array): string => new TextDecoder(encoding).decode(bytes)

/** Control characters no text has; tab, line ends, form feed and escape (colours in logs) are fine. */
const isBinary = (byte: number): boolean => byte < 32 && !(byte >= 9 && byte <= 13) && byte !== 27
