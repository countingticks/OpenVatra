// The session the side panel's web pages live in: one in memory, or one on disk while the user keeps cookies. Its pages
// are treated as hostile: core's relay, which reaches public addresses only, is the one way out, and nothing on this PC
// is offered. Nothing here logs an address or a cookie.
import type { Cookie, CookiesSetDetails, Session } from 'electron'
import type { KeepCookies } from '../../shared/browser'
import type { RelayClient } from '../core/relayClient'
import { headerText, nameInUrl, type AnsweredFile } from './webFile'

export interface BrowserSession {
  /** The one new pages are made in; another one after use(). */
  readonly session: Session
  /** Whether this is a session of web pages, the one in use or the one from before. */
  owns(session: Session): boolean
  /** Changes to the other session and takes the cookies along; what the old one held is deleted. No page may be open. */
  use(keep: KeepCookies): Promise<void>
  /** Deletes everything the pages stored. No page may be open. */
  clear(): Promise<void>
  /** Writes to disk what is still only in memory, when cookies are kept. */
  save(): Promise<void>
  /** The session's way out is open. Rejects when core can't open it; pages then fail, they never go direct. */
  connect(): Promise<void>
  disconnect(): Promise<void>
  /** Core went away: the next connect() asks for a new relay. */
  forget(): void
  /** Answers `login`: the relay's sign-in, or null for everything else. */
  signIn(
    info: { isProxy: boolean; host: string; port: number },
    firstAttempt: boolean
  ): { user: string; password: string } | null
}

interface SessionDeps {
  keep: KeepCookies
  /** Asked at most once for each kind, and only when that kind is first needed. */
  makeSession(keep: KeepCookies): Session
  relay: RelayClient
  /** Electron's own; what names this app is cut from it. */
  userAgent: string
  /** A page's main frame was answered with a file. */
  onFile(contentsId: number, file: AnsweredFile): void
}

export function createBrowserSession(deps: SessionDeps): BrowserSession {
  const { relay, userAgent, onFile } = deps
  const made = new Map<KeepCookies, Session>()
  /** The session of this kind, guarded. Whoever makes it sets its proxy at once. */
  const sessionFor = (keep: KeepCookies): Session => {
    const known = made.get(keep)
    if (known) return known
    const session = deps.makeSession(keep)
    made.set(keep, session)
    refusePermissions(session)
    filterRequests(session, onFile)
    session.setUserAgent(plainUserAgent(userAgent))
    // It would download a dictionary, past the relay.
    session.setSpellCheckerEnabled(false)
    return session
  }

  let current = { keep: deps.keep, session: sessionFor(deps.keep) }

  // The way out: opens and closes the relay and keeps the proxy of the session in use in step with it.
  type Kind = 'connect' | 'disconnect'
  let open: { port: number; password: string } | null = null
  // Raised by forget(): a relay asked for before that may belong to the core that is gone.
  let core = 0
  /** The last change under way. Changes run one after the other; `kind` is null once it can't be shared any more. */
  let last: { kind: Kind | null; done: Promise<void> } | null = null

  // Every connect() sets the proxy again and reports a failure then.
  const closeProxy = (): Promise<void> => setProxy(current.session, closedPort).catch(() => undefined)

  /** Runs after the changes before it. One without a kind is never shared. */
  const change = (kind: Kind | null, run: () => Promise<void>): Promise<void> => {
    if (kind && last?.kind === kind) return last.done
    const before = last?.done.catch(() => undefined) ?? Promise.resolve()
    const done = before.then(run).finally(() => {
      if (last?.done === done) last = null
    })
    last = { kind, done }
    return done
  }

  const start = async (): Promise<void> => {
    if (open) return
    const asked = core
    const assertSameCore = (): void => {
      if (asked !== core) throw new Error('core went away')
    }
    const started = await relay.start()
    assertSameCore()
    try {
      await setProxy(current.session, started.port)
    } catch (error) {
      await closeProxy()
      throw error
    }
    assertSameCore()
    open = started
    // Connections of an earlier relay would be used again.
    await current.session.closeAllConnections()
  }

  const stop = async (): Promise<void> => {
    if (!open) return
    open = null
    await closeProxy()
    // A core that is gone has no relay either.
    await relay.stop().catch(() => undefined)
  }

  const changeTo = async (keep: KeepCookies): Promise<void> => {
    if (keep === current.keep) return
    await stop()
    const old = current.session
    await withoutDetails(async () => {
      const session = sessionFor(keep)
      await setProxy(session, closedPort)
      await copyCookies(old, session)
      if (keep === 'clear') await session.cookies.flushStore()
      current = { keep, session }
    })
    await empty(old)
  }

  void closeProxy()
  return {
    get session() {
      return current.session
    },
    owns: (session) => [...made.values()].includes(session),
    use: (keep) => change(null, () => changeTo(keep)),
    clear: () =>
      change(null, async () => {
        await stop()
        await empty(current.session)
      }),
    save: () =>
      withoutDetails(async () => {
        if (current.keep !== 'clear') return
        current.session.flushStorageData()
        await current.session.cookies.flushStore()
      }),
    connect: () => (open && !last ? Promise.resolve() : change('connect', start)),
    disconnect: () => change('disconnect', stop),
    forget() {
      core++
      open = null
      if (last) last.kind = null
      void closeProxy()
    },
    signIn({ isProxy, host, port }, firstAttempt) {
      if (!open || !firstAttempt || !isProxy || host !== '127.0.0.1' || port !== open.port) return null
      // The relay takes any user name.
      return { user: 'page', password: open.password }
    }
  }
}

/** A port where nobody listens: without a relay a page fails, where "direct" would let it reach this PC. */
const closedPort = 1

const setProxy = (session: Session, port: number): Promise<void> =>
  session.setProxy({
    proxyRules: `http=127.0.0.1:${port};https=127.0.0.1:${port}`,
    // Without this rule Chromium connects to local addresses by itself.
    proxyBypassRules: '<-loopback>'
  })

/** Electron's own error may hold an address or a cookie. */
async function withoutDetails(run: () => Promise<void>): Promise<void> {
  try {
    await run()
  } catch {
    throw new Error('The browsing data could not be cleared')
  }
}

/** Deletes all that the session's pages left, as much of it as can be when a part fails. */
function empty(session: Session): Promise<void> {
  const steps = [
    () => session.clearData(),
    () => session.clearAuthCache(),
    () => session.clearHostResolverCache(),
    () => session.clearCodeCaches({}),
    () => session.closeAllConnections()
  ]
  return withoutDetails(async () => {
    const results = await Promise.allSettled(steps.map(async (step) => step()))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  })
}

async function copyCookies(from: Session, to: Session): Promise<void> {
  const cookies = await from.cookies.get({})
  // One that is refused is left out.
  await Promise.all(cookies.map((cookie) => to.cookies.set(detailsOf(cookie)).catch(() => undefined)))
}

function detailsOf(cookie: Cookie): CookiesSetDetails {
  const { name, value, domain = '', path = '/', secure, httpOnly, sameSite } = cookie
  return {
    url: `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`,
    name,
    value,
    path,
    secure,
    httpOnly,
    sameSite,
    // With a domain it would also go to the site's subdomains.
    ...(cookie.hostOnly ? {} : { domain }),
    ...(cookie.session ? {} : { expirationDate: cookie.expirationDate })
  }
}

function refusePermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, callback) => callback(null))
}

const requestSchemes = new Set(['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:'])

/** No `allow-modals`: dialogs and print() stay shut. Downloads are allowed so that they reach `will-download`. */
const sandboxPolicy =
  'sandbox allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-top-navigation-by-user-activation'

/** What a page may ask for and what it may be answered with. A session takes one listener for each of these events. */
function filterRequests(session: Session, onFile: SessionDeps['onFile']): void {
  /** What last answered each page's main frame. */
  const answered = new Map<number, AnsweredFile>()

  // Among the rest is `chrome-extension:`, from where Chromium's PDF viewer loads.
  session.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({ cancel: !requestSchemes.has(schemeOf(url)) })
  )

  // The script of a service worker. A page that one makes up has no response headers, so it would miss the sandbox.
  session.webRequest.onBeforeSendHeaders(({ requestHeaders }, callback) =>
    callback({ cancel: Object.keys(requestHeaders).some((name) => name.toLowerCase() === 'service-worker') })
  )

  session.webRequest.onHeadersReceived((details, callback) => {
    const { resourceType, webContentsId, url, method, responseHeaders = {} } = details
    if (resourceType !== 'mainFrame' && resourceType !== 'subFrame') return callback({})
    const ofPage = resourceType === 'mainFrame' ? webContentsId : undefined
    const types = contentTypes(responseHeaders)
    const file: AnsweredFile = {
      url,
      name: nameInUrl(url),
      type: headerText(headerValues(responseHeaders, 'Content-Type')),
      repeatable: method === 'GET'
    }
    if (types.some((type) => pdfTypes.has(type))) {
      if (ofPage !== undefined) onFile(ofPage, file)
      return callback({ cancel: true })
    }
    if (ofPage !== undefined) answered.set(ofPage, file)
    // Chromium would look into the content to find the type, and open a PDF.
    const guessed = types.length === 0 || types.some((type) => unknownTypes.has(type))
    const typed = guessed ? withHeader(responseHeaders, 'Content-Type', ['text/html']) : responseHeaders
    // Offered as a download, a picture, sound or film is still shown as a page. Nothing that can hold a script is.
    const shown =
      types.length > 0 && types.every(isMedia) ? withoutHeader(typed, 'Content-Disposition') : typed
    const policies = [...headerValues(shown, 'Content-Security-Policy'), sandboxPolicy]
    callback({ responseHeaders: withHeader(shown, 'Content-Security-Policy', policies) })
  })

  session.on('will-download', (event, item, contents) => {
    event.preventDefault()
    // A frame's download or a download link leaves the page as it is, so only the page's own answer is reported.
    // There is no page when it was closed meanwhile.
    const file = contents && answered.get(contents.id)
    if (!file || file.url !== item.getURL()) return
    answered.delete(contents.id)
    onFile(contents.id, { ...file, name: item.getFilename() })
  })
}

type Headers = Record<string, string[]>

const pdfTypes = new Set(['application/pdf', 'application/x-pdf', 'text/pdf'])
const isMedia = (type: string): boolean => /^(image|audio|video)\//.test(type) && !type.includes('xml')
const unknownTypes = new Set(['application/unknown', 'unknown/unknown'])

/**
 * The types an answer claims, read as Chromium does: several headers or several values in one are all candidates, a
 * type ends at white space, `;` or `(`, and one without a slash, or a bare wildcard, counts as none.
 */
function contentTypes(headers: Headers): string[] {
  return headerValues(headers, 'Content-Type')
    .flatMap((value) => value.split(','))
    .map((value) => (value.trim().split(/[\s;(]/)[0] ?? '').toLowerCase())
    .filter((type) => type.includes('/') && type !== '*/*')
}

function headerValues(headers: Headers, name: string): string[] {
  return Object.entries(headers).flatMap(([key, values]) =>
    key.toLowerCase() === name.toLowerCase() ? values : []
  )
}

/** The headers with this one set to `values`, in whatever case it was there before. */
function withHeader(headers: Headers, name: string, values: string[]): Headers {
  return { ...withoutHeader(headers, name), [name]: values }
}

function withoutHeader(headers: Headers, name: string): Headers {
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== name.toLowerCase())
  )
}

function schemeOf(url: string): string {
  try {
    return new URL(url).protocol
  } catch {
    return ''
  }
}

/** The user agent of plain Chrome: without the tokens that name this app and Electron. */
function plainUserAgent(userAgent: string): string {
  return userAgent.replace(/ (?!(?:Mozilla|AppleWebKit|Chrome|Safari)\/)[^\s/()]+\/\S+/g, '')
}
