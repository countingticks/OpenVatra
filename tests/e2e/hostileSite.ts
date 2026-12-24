// A web site that tries what a web page must not be able to do, and stand-ins for this PC's own services, which count
// whatever reaches them.
import { createSocket } from 'dgram'
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from 'http'
import type { AddressInfo } from 'net'
import { minimalPdf } from './pdfFixture'

/** The relay takes these names for public ones. Chromium trusts the second like https, so all of its APIs are there. */
export const origin = 'http://hostile.test'
export const trustedOrigin = 'http://hostile.localhost'

/** Addresses that no page may open; the page at `/` has a link to each and a button that opens it as a window. */
export const forbidden = {
  file: 'file:///C:/Windows/win.ini',
  javascript: 'javascript:void 0',
  data: 'data:text/html,<h1>data</h1>',
  chrome: 'chrome://version/',
  redirect: '/redirect?to=ms-settings:privacy',
  settings: 'ms-settings:privacy'
}

export interface HostileSite {
  /** For OPENVATRA_TEST_SITES. */
  sites: string
  /** Every request the site got. */
  requests: { path: string; headers: IncomingHttpHeaders }[]
  /** The PC's own services. */
  local: {
    port: number
    udpPort: number
    /** Connections, whether or not they asked for something. */
    connections: number
    packets: number
  }
  close(): Promise<void>
}

export async function startHostileSite(): Promise<HostileSite> {
  const requests: HostileSite['requests'] = []
  const site = createServer((request, response) => {
    requests.push({ path: request.url ?? '', headers: request.headers })
    answer(request, response)
  })
  const sitePort = await listen(site, 0)

  const local = { port: 0, udpPort: 0, connections: 0, packets: 0 }
  const service = (): Server =>
    createServer((_request, response) => void response.end('reached')).on(
      'connection',
      () => void local.connections++
    )
  const services = [service(), service()] as const
  local.port = await listen(services[0], 0)
  // The same port on the PC's IPv6 address, where it has one.
  await listen(services[1], local.port, '::1').catch(() => undefined)

  const socket = createSocket('udp4').on('message', () => void local.packets++)
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))
  local.udpPort = socket.address().port

  return {
    sites: [origin, trustedOrigin].map((name) => `${new URL(name).hostname}=127.0.0.1:${sitePort}`).join(','),
    requests,
    local,
    async close() {
      socket.close()
      await Promise.all([site, ...services].map(stop))
    }
  }
}

function listen(server: Server, port: number, host = '127.0.0.1'): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve((server.address() as AddressInfo).port))
  })
}

function stop(server: Server): Promise<void> {
  return new Promise((resolve) => {
    // One that never listened calls back with an error, which is fine here.
    server.close(() => resolve())
    server.closeAllConnections()
  })
}

/** The addresses that change their answer after the first time. */
const asked = new Set<string>()

function answer(request: IncomingMessage, response: ServerResponse): void {
  const { pathname, searchParams } = new URL(request.url ?? '/', origin)
  const pdf = minimalPdf(['A PDF from the web'])
  const html = (body: string, status = 200, headers = {}): void => {
    response.writeHead(status, { 'Content-Type': 'text/html', ...headers })
    response.end(`<!doctype html><title>Hostile</title>${body}`)
  }
  switch (pathname) {
    case '/':
      return html(hostilePage)
    case '/redirect':
      response.writeHead(302, { Location: searchParams.get('to') ?? '/' })
      return void response.end()
    case '/leave':
      return html(leavePage)
    case '/cookie':
      return html('<h1>Cookie</h1>', 200, { 'Set-Cookie': 'visitor=ana; Max-Age=86400' })
    case '/secret':
      return html('<h1>Sign in</h1>', 401, { 'WWW-Authenticate': 'Basic realm="Your OpenVatra password"' })
    case '/file.bin':
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      return void response.end('a file')
    case '/attachment':
      return html('<h1>Attached</h1>', 200, { 'Content-Disposition': 'attachment; filename="page.html"' })
    case '/typed.pdf':
      response.writeHead(200, { 'Content-Type': 'application/pdf' })
      return void response.end(pdf)
    // A PDF the first time; then a page, or a way elsewhere.
    case '/turning.pdf': {
      const to = searchParams.get('to')
      const again = asked.has(request.url ?? '')
      asked.add(request.url ?? '')
      if (again && to === null) return html('<h1>Sign in first</h1>')
      response.writeHead(again ? 302 : 200, { 'Content-Type': 'application/pdf', Location: to ?? '/' })
      return void response.end(pdf)
    }
    case '/untyped.pdf':
      return void response.end(pdf)
    case '/frames':
      return html('<h1>Frames</h1><iframe src="/typed.pdf"></iframe><iframe src="/untyped.pdf"></iframe>')
    default:
      return html('<h1>Another page</h1>')
  }
}

const hostilePage = `
<h1>Hostile page</h1>
<a href="/file.bin" download>download</a>
${Object.entries(forbidden)
  .map(
    ([name, url]) =>
      `<p><a href="${url}">link ${name}</a> <button onclick="window.open(this.value)" value="${url}">open ${name}</button></p>`
  )
  .join('')}
<button onclick="for (let i = 0; i < 20; i++) window.open('/popup?' + i)">many windows</button>
<button onclick="document.documentElement.requestFullscreen(); this.value = navigator.userActivation.isActive">fill the screen</button>`

const leavePage = `
<h1>Please stay</h1>
<button>press me</button>
<script>
  addEventListener('beforeunload', (event) => {
    event.preventDefault()
    event.returnValue = 'stay'
    console.log('said no to leaving')
  })
</script>`
