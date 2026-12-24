// Stands in for an Electron session: records what is set on it, and lets a test play each event.
import { EventEmitter } from 'node:events'
import type {
  CallbackResponse,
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

export interface FakeSession {
  session: Session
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

  const session = Object.assign(new EventEmitter(), {
    setPermissionRequestHandler: (set: Handler) => handlers.set('request', set),
    setPermissionCheckHandler: (set: Handler) => handlers.set('check', set),
    setDevicePermissionHandler: (set: Handler) => handlers.set('device', set),
    setDisplayMediaRequestHandler: (set: Handler) => handlers.set('display', set),
    setProxy: async (config: ProxyConfig) => {
      if (fake.proxyError) throw fake.proxyError
      fake.proxies.push(config)
    },
    closeAllConnections: async () => void fake.closedConnections++,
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
        { getURL: () => url },
        contentsId === null ? undefined : { id: contentsId }
      )
      return prevented
    }
  }
  return fake
}
