// Stands in for an Electron session: records what is set on it, and lets a test play each event.
import { EventEmitter } from 'node:events'
import type {
  CallbackResponse,
  Cookie,
  CookiesSetDetails,
  HeadersReceivedResponse,
  OnBeforeRequestListenerDetails,
  OnBeforeSendHeadersListenerDetails,
  OnHeadersReceivedListenerDetails,
  ProxyConfig,
  Session
} from 'electron'

type Listener<Details, Answer> = (details: Details, callback: (answer: Answer) => void) => void
type Handler = (...args: unknown[]) => unknown

/** The one listener an event of `webRequest` takes. */
function requestEvent<Details, Answer>(): {
  on(listener: Listener<Details, Answer>): void
  play(details: Partial<Details>): Answer
} {
  let current: Listener<Details, Answer> | null = null
  return {
    on: (listener) => void (current = listener),
    play(details) {
      let answer: Answer | undefined
      current?.(details as Details, (given) => (answer = given))
      if (answer === undefined) throw new Error('The request got no answer')
      return answer
    }
  }
}

/** The calls about stored data. */
type DataCall =
  | 'clearData'
  | 'clearAuthCache'
  | 'clearHostResolverCache'
  | 'clearCodeCaches'
  | 'closeAllConnections'
  | 'flushStorageData'
  | 'cookies.get'
  | 'cookies.flushStore'

export interface FakeSession {
  session: Session
  /** Set by a test; `clearData` takes them all. */
  cookies: Cookie[]
  /** The name of a cookie that can't be set. */
  refusedCookie: string | null
  /** Every call about stored data, in order. */
  calls: DataCall[]
  /** The calls that fail, with an address in the error. */
  failing: Set<DataCall>
  /** What `clearData` waits for. */
  held: Promise<void> | null
  /** Runs at each of these calls. */
  onCall: ((call: DataCall) => void) | null
  /** Every setProxy(), in order. */
  proxies: ProxyConfig[]
  /** Set by a test to make setProxy() fail. */
  proxyError: Error | null
  closedConnections: number
  userAgent: string
  spellChecker: boolean
  /** Asks each permission handler; throws when it isn't set. */
  requestPermission(permission: string): unknown
  checkPermission(permission: string): unknown
  checkDevice(deviceType: string): unknown
  /** What a page that wants to record the screen gets. */
  displayMedia(): unknown
  beforeRequest(details: Partial<OnBeforeRequestListenerDetails>): CallbackResponse
  beforeSendHeaders(details: Partial<OnBeforeSendHeadersListenerDetails>): CallbackResponse
  headersReceived(details: Partial<OnHeadersReceivedListenerDetails>): HeadersReceivedResponse
  /** A download starts, from this page or from one that is gone. Returns whether it was prevented. */
  download(url: string, contentsId: number | null): boolean
}

/** The cookie Chromium keeps for these details: without a domain it belongs to the address's host alone. */
function cookieFrom(details: CookiesSetDetails): Cookie {
  const { hostname, protocol } = new URL(details.url)
  if (details.secure && protocol !== 'https:') throw new Error('Failed to set cookie')
  return {
    name: details.name ?? '',
    value: details.value ?? '',
    domain: details.domain ?? hostname,
    hostOnly: details.domain === undefined,
    path: details.path,
    secure: details.secure,
    httpOnly: details.httpOnly,
    sameSite: details.sameSite ?? 'unspecified',
    session: details.expirationDate === undefined,
    ...(details.expirationDate === undefined ? {} : { expirationDate: details.expirationDate })
  }
}

export function createFakeSession(): FakeSession {
  const handlers = new Map<string, Handler>()
  const handler = (name: string): Handler => {
    const set = handlers.get(name)
    if (!set) throw new Error(`No ${name} handler is set`)
    return set
  }
  const answerOf = (name: string, ...args: unknown[]): unknown => {
    let answer: unknown = 'no answer'
    handler(name)(...args, (given: unknown) => (answer = given))
    return answer
  }
  const beforeRequest = requestEvent<OnBeforeRequestListenerDetails, CallbackResponse>()
  const beforeSendHeaders = requestEvent<OnBeforeSendHeadersListenerDetails, CallbackResponse>()
  const headersReceived = requestEvent<OnHeadersReceivedListenerDetails, HeadersReceivedResponse>()

  const called = (call: DataCall): void => {
    fake.calls.push(call)
    fake.onCall?.(call)
    if (fake.failing.has(call)) throw new Error(`${call} failed at https://secret.example/`)
  }

  const session = Object.assign(new EventEmitter(), {
    cookies: {
      get: async () => {
        called('cookies.get')
        return [...fake.cookies]
      },
      set: async (details: CookiesSetDetails) => {
        if (details.name === fake.refusedCookie) throw new Error('Failed to set cookie')
        fake.cookies.push(cookieFrom(details))
      },
      flushStore: async () => called('cookies.flushStore')
    },
    clearData: async () => {
      called('clearData')
      await fake.held
      fake.cookies = []
    },
    clearAuthCache: async () => called('clearAuthCache'),
    clearHostResolverCache: async () => called('clearHostResolverCache'),
    clearCodeCaches: async () => called('clearCodeCaches'),
    flushStorageData: () => called('flushStorageData'),
    setPermissionRequestHandler: (set: Handler) => handlers.set('request', set),
    setPermissionCheckHandler: (set: Handler) => handlers.set('check', set),
    setDevicePermissionHandler: (set: Handler) => handlers.set('device', set),
    setDisplayMediaRequestHandler: (set: Handler) => handlers.set('display', set),
    setProxy: async (config: ProxyConfig) => {
      if (fake.proxyError) throw fake.proxyError
      fake.proxies.push(config)
    },
    closeAllConnections: async () => {
      fake.closedConnections++
      called('closeAllConnections')
    },
    setUserAgent: (userAgent: string) => void (fake.userAgent = userAgent),
    setSpellCheckerEnabled: (on: boolean) => void (fake.spellChecker = on),
    webRequest: {
      onBeforeRequest: beforeRequest.on,
      onBeforeSendHeaders: beforeSendHeaders.on,
      onHeadersReceived: headersReceived.on
    }
  })

  const fake: FakeSession = {
    session: session as unknown as Session,
    cookies: [],
    refusedCookie: null,
    calls: [],
    failing: new Set(),
    held: null,
    onCall: null,
    proxies: [],
    proxyError: null,
    closedConnections: 0,
    userAgent: '',
    spellChecker: true,
    requestPermission: (permission) => answerOf('request', null, permission),
    checkPermission: (permission) => handler('check')(null, permission, 'https://example.com', {}),
    checkDevice: (deviceType) => handler('device')({ deviceType, origin: 'https://example.com', device: {} }),
    displayMedia: () => answerOf('display', {}),
    beforeRequest: beforeRequest.play,
    beforeSendHeaders: beforeSendHeaders.play,
    headersReceived: headersReceived.play,
    download(url, contentsId) {
      let prevented = false
      const event = { preventDefault: () => (prevented = true) }
      session.emit(
        'will-download',
        event,
        { getURL: () => url, getFilename: () => 'named by the site.zip' },
        contentsId === null ? undefined : { id: contentsId }
      )
      return prevented
    }
  }
  return fake
}
