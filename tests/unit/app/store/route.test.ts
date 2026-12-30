import { describe, expect, it } from 'vitest'
import { parseRoute, routePath, sameRoute, type Route } from '@app/store/route'

const shapes: Route[] = [
  { tab: 'chat' },
  { tab: 'chat', chatId: 'a' },
  { tab: 'chat', projectId: 'p' },
  { tab: 'chat', projectId: 'p', newChat: true },
  { tab: 'chat', temporary: true },
  { tab: 'chat', chatId: 'a', temporary: true },
  { tab: 'chat', projectId: 'p', newChat: true, temporary: true }
]

describe('routes', () => {
  it.each(shapes)('round trips %o', (route) => {
    expect(parseRoute(routePath(route))).toEqual(route)
  })

  it('encodes ids in the path and decodes them back', () => {
    const route: Route = { tab: 'chat', chatId: 'a/b c%é' }
    const path = routePath(route)
    expect(path).toBe('chat/a%2Fb%20c%25%C3%A9')
    expect(parseRoute(path)).toEqual(route)
  })

  it('gives exactly { tab } for a bare chat, with no undefined keys', () => {
    const route = parseRoute('chat')
    expect(route).toStrictEqual({ tab: 'chat' })
  })

  it.each([
    '',
    'settings',
    'Chat',
    'chat/',
    '/chat',
    'chat/a/b',
    'chat/a/new',
    'chat/project',
    'chat/project/',
    'chat/project/p/old',
    'chat/project/p/new/x',
    'chat/project/p/temporary/x',
    'chat/temporary/',
    'chat/temporary/a/b',
    'code',
    'code/p/r',
    'automations/t',
    'chat/%E0%A4%A'
  ])('rejects %j', (path) => {
    expect(parseRoute(path)).toBeNull()
  })

  it('writes the paths of a project', () => {
    expect(routePath({ tab: 'chat', projectId: 'p/1' })).toBe('chat/project/p%2F1')
    expect(routePath({ tab: 'chat', projectId: 'p', newChat: true })).toBe('chat/project/p/new')
  })

  it('writes the chat when a route has a chat and a project', () => {
    expect(routePath({ tab: 'chat', chatId: 'a', projectId: 'p', newChat: true })).toBe('chat/a')
  })

  it('writes a new chat without a project as chat', () => {
    expect(routePath({ tab: 'chat', newChat: true })).toBe('chat')
  })

  it('writes the paths of a temporary chat', () => {
    expect(routePath({ tab: 'chat', temporary: true })).toBe('chat/temporary')
    expect(routePath({ tab: 'chat', chatId: 'a/b', temporary: true })).toBe('chat/temporary/a%2Fb')
    expect(routePath({ tab: 'chat', projectId: 'p', newChat: true, temporary: true })).toBe(
      'chat/project/p/temporary'
    )
  })

  it('compares routes by path', () => {
    expect(sameRoute({ tab: 'chat', chatId: 'a' }, { tab: 'chat', chatId: 'a' })).toBe(true)
    expect(sameRoute({ tab: 'chat', chatId: 'a' }, { tab: 'chat', chatId: 'b' })).toBe(false)
    expect(sameRoute({ tab: 'chat' }, { tab: 'chat', temporary: true })).toBe(false)
  })
})
