// The addresses of the side panel's pages: what may be loaded, and how an address is shown. Used by main and the UI.

/** The one check every page address passes, typed or not: http or https, a host, no user name or password. */
export function isPageUrl(url: string): boolean {
  const parsed = parse(url)
  if (!parsed) return false
  const { protocol, hostname, username, password } = parsed
  return (protocol === 'http:' || protocol === 'https:') && !!hostname && !username && !password
}

/** What was typed into the address bar as the address to load; null when it isn't one. Nothing is ever searched for. */
export function typedAddress(text: string): string | null {
  const typed = text.trim()
  // URL would drop or escape white space, and so load something else than what was typed.
  if (!typed || /\s/.test(typed)) return null
  const hasWebScheme = /^https?:\/\//i.test(typed)
  // `example.com:8443` reads as a scheme too, but one is never followed by just a port.
  const hasPort = /^[^/?#:]+:\d+(?=[/?#]|$)/.test(typed)
  if (!hasWebScheme && !hasPort && /^[a-z][a-z\d+.-]*:/i.test(typed)) return null

  const url = parse(hasWebScheme ? typed : `https://${typed}`)
  if (!url || !isPageUrl(url.href)) return null
  // A single word is more likely a search than a host.
  const { hostname } = url
  const isHost = hostname.includes('.') || hostname === 'localhost' || hostname.startsWith('[')
  return hasWebScheme || isHost ? url.href : null
}

/** The address to show: without a text fragment, letters of other alphabets as `xn--`. */
export function shownAddress(url: string): string {
  const parsed = parse(url)
  if (!parsed) return url
  const directive = parsed.hash.indexOf(':~:')
  // Setting the hash to nothing drops the `#` too.
  if (directive !== -1) parsed.hash = parsed.hash.slice(1, directive)
  return parsed.href
}

/** Whether an address looks like one on this PC or its network. For the wording only: core is what refuses it. */
export function looksLocal(url: string): boolean {
  const host = parse(url)?.hostname.replace(/\.$/, '')
  if (!host) return false
  if (host.startsWith('[')) return isLocalIPv6(host.slice(1, -1))
  if (!host.includes('.') || /\.(localhost|local)$/.test(host)) return true
  // URL has already turned every way to write an IPv4 address into four decimal numbers.
  return /^\d+\.\d+\.\d+\.\d+$/.test(host) && isLocalIPv4(host.split('.').map(Number))
}

function isLocalIPv4([a = 0, b = 0]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

/** `address` is in the short form URL gives. */
function isLocalIPv6(address: string): boolean {
  if (address === '::' || address === '::1') return true
  const mapped = /^::ffff:([\da-f]+):[\da-f]+$/.exec(address)
  if (mapped) {
    const high = parseInt(mapped[1] ?? '', 16)
    return isLocalIPv4([high >> 8, high & 0xff])
  }
  const first = parseInt(address.split(':')[0] || '0', 16)
  // fc00::/7 is private, fe80::/10 link-local.
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80
}

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}
