const maxLength = 253

/** The site of an address or of what the user typed, as core keeps it: 'https://www.Example.com/a' → 'example.com'. Null when it is none. */
export function siteName(text: string): string | null {
  const typed = text.trim().replace(/^\*\./, '')
  const hasScheme = typed.includes('://')
  let url: URL
  try {
    url = new URL(hasScheme ? typed : `http://${typed}`)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  // Without a scheme, what stands before an @ is a mail address or a mailto: link, not a site.
  if (!hasScheme && (url.username !== '' || url.password !== '')) return null
  const host = url.hostname.replace(/\.$/, '').replace(/^www\./, '')
  // URL writes every form of an IPv4 address as four numbers; an IPv6 one has brackets, which no label may.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.length > maxLength) return null
  const labels = host.split('.')
  return labels.length > 1 && labels.every((label) => /^[a-z0-9_-]+$/.test(label)) ? host : null
}

/** The entries of `blocked` that cover the site: itself or a domain above it. */
export function blockedBy(blocked: readonly string[], site: string): string[] {
  return blocked.filter((entry) => site === entry || site.endsWith(`.${entry}`))
}
