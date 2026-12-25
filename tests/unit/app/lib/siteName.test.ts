import { describe, expect, it } from 'vitest'
import { blockedBy, siteName } from '@app/lib/siteName'

describe('siteName', () => {
  it.each([
    ['https://www.Example.com/a', 'example.com'],
    ['  example.com  ', 'example.com'],
    ['*.example.com', 'example.com'],
    ['Example.COM.', 'example.com'],
    ['http://sub.example.com/x', 'sub.example.com'],
    ['example.com/path?q=1', 'example.com'],
    ['example.com:8080', 'example.com'],
    ['my_host-1.example.com', 'my_host-1.example.com'],
    ['münchen.de', 'xn--mnchen-3ya.de']
  ])('%s is the site %s', (text, site) => {
    expect(siteName(text)).toBe(site)
  })

  it.each([
    'localhost',
    '192.168.0.1',
    '[::1]',
    'mailto:a@b.co',
    '',
    'ftp://example.com',
    'not a site.com',
    'a..example.com',
    'exa!mple.com',
    `${'a.'.repeat(126)}com`
  ])('%s is no site', (text) => {
    expect(siteName(text)).toBeNull()
  })
})

describe('blockedBy', () => {
  it('finds the site itself and the domains above it', () => {
    expect(blockedBy(['b.com', 'a.b.com', 'xb.com'], 'a.b.com')).toEqual(['b.com', 'a.b.com'])
  })
})
