// @vitest-environment node
import { expect, it } from 'vitest'
import { isPageUrl, looksLocal, shownAddress, typedAddress } from '../../../src/shared/webAddress'

it.each([
  ['https://example.com/', true],
  ['http://example.com:8443/x?a=b#c', true],
  ['https://ana@example.com/', false],
  ['https://ana:pw@example.com/', false],
  ['https://', false],
  ['example.com', false],
  ['', false],
  ['file:///C:/Windows/win.ini', false],
  ['javascript:alert(1)', false],
  ['data:text/html,x', false],
  ['blob:https://example.com/1', false],
  ['chrome://gpu', false],
  ['about:blank', false],
  ['mailto:ana@example.com', false],
  ['ms-settings:display', false],
  ['view-source:https://example.com/', false]
])('isPageUrl(%j) is %j', (url, expected) => {
  expect(isPageUrl(url)).toBe(expected)
})

it.each([
  // With a scheme the text is taken as it is.
  ['http://example.com', 'http://example.com/'],
  ['HTTPS://Example.com/A', 'https://example.com/A'],
  ['https://weather', 'https://weather/'],
  // Without one, https.
  ['example.com', 'https://example.com/'],
  ['  example.com/a?b=c#d \n', 'https://example.com/a?b=c#d'],
  ['example.com:8443/x', 'https://example.com:8443/x'],
  ['localhost', 'https://localhost/'],
  ['localhost:3000', 'https://localhost:3000/'],
  ['1.1.1.1', 'https://1.1.1.1/'],
  ['[::1]:8080/x', 'https://[::1]:8080/x'],
  // Not addresses.
  ['', null],
  ['weather', null],
  ['weather:80', null],
  ['weather tomorrow', null],
  ['example.com/a b', null],
  ['https://example.com/a b', null],
  ['https://exam\tple.com', null],
  ['https://', null],
  // Other schemes, and user names.
  ['file:///C:/Windows/win.ini', null],
  ['javascript:alert(1)', null],
  ['javascript:1', null],
  ['data:text/html,x', null],
  ['chrome://gpu', null],
  ['about:blank', null],
  ['mailto:ana@example.com', null],
  ['ms-settings:display', null],
  ['view-source:https://example.com/', null],
  ['https://ana@example.com/', null],
  ['https://ana:pw@example.com/', null],
  ['ana@example.com', null],
  ['example.com:80@evil.com', null]
])('typedAddress(%j) is %j', (text, expected) => {
  expect(typedAddress(text)).toBe(expected)
})

it.each([
  ['https://example.com/a#part:~:text=a', 'https://example.com/a#part'],
  ['https://example.com/a#:~:text=a', 'https://example.com/a'],
  ['https://example.com/a#part', 'https://example.com/a#part'],
  ['https://example.com/a:~:b', 'https://example.com/a:~:b'],
  // The first letter is a Cyrillic one.
  ['https://\u0430pple.com', 'https://xn--pple-43d.com/'],
  ['no address', 'no address'],
  ['', '']
])('shownAddress(%j) is %j', (url, expected) => {
  expect(shownAddress(url)).toBe(expected)
})

it.each([
  ['http://nas/', true],
  ['http://localhost:3000/', true],
  ['http://localhost./', true],
  ['http://app.localhost/', true],
  ['http://printer.local/', true],
  ['http://127.0.0.1/', true],
  ['http://2130706433/', true],
  ['http://0.0.0.0/', true],
  ['http://10.0.0.1/', true],
  ['http://172.16.0.1/', true],
  ['http://172.32.0.1/', false],
  ['http://192.168.1.1/', true],
  ['http://169.254.1.1/', true],
  ['http://1.1.1.1/', false],
  ['http://[::1]/', true],
  ['http://[::]/', true],
  ['http://[fe80::1]/', true],
  ['http://[fd00::1]/', true],
  ['http://[::ffff:127.0.0.1]/', true],
  ['http://[::ffff:1.1.1.1]/', false],
  ['http://[2606:4700::1111]/', false],
  ['https://example.com/', false],
  ['https://local.example.com/', false],
  ['no address', false]
])('looksLocal(%j) is %j', (url, expected) => {
  expect(looksLocal(url)).toBe(expected)
})
