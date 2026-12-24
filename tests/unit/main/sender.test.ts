// @vitest-environment node
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import { createSenderCheck } from '../../../src/main/ipc/sender'
import type { AppWindow } from '../../../src/main/window'

// electron-log needs Electron, which isn't there in a unit test.
vi.mock('../../../src/main/logger', () => ({ log: { warn: vi.fn() } }))

const appUrl = 'file:///C:/OpenVatra/index.html'

interface Frame {
  url: string
}

const appWindowOn = (mainFrame: Frame): AppWindow =>
  ({ window: { name: 'the app window' }, contents: { mainFrame } }) as unknown as AppWindow

const from = (senderFrame: Frame | null): IpcMainInvokeEvent =>
  ({ senderFrame }) as unknown as IpcMainInvokeEvent

it("answers the app's main frame at the app's URL, and gives its window", () => {
  const frame = { url: appUrl }
  const own = appWindowOn(frame)
  const sender = createSenderCheck(appUrl, () => own)

  expect(() => sender.assertFromApp(from(frame))).not.toThrow()
  expect(sender.senderWindow(from(frame))).toBe(own.window)
})

const appFrame: Frame = { url: appUrl }
const movedFrame: Frame = { url: 'https://example.com/' }

it.each<{ name: string; own: AppWindow | null; frame: Frame | null }>([
  { name: 'no window yet', own: null, frame: appFrame },
  { name: "another frame with the app's URL", own: appWindowOn(appFrame), frame: { url: appUrl } },
  { name: "the app's main frame on another URL", own: appWindowOn(movedFrame), frame: movedFrame },
  { name: 'an event without a frame', own: appWindowOn(appFrame), frame: null }
])('refuses $name', ({ own, frame }) => {
  const sender = createSenderCheck(appUrl, () => own)

  expect(() => sender.assertFromApp(from(frame))).toThrow('Request refused')
  expect(() => sender.senderWindow(from(frame))).toThrow('Request refused')
})
