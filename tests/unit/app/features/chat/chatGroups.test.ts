import { describe, expect, it } from 'vitest'
import type { ChatItem, ProjectItem } from '@app/core/generated'
import {
  groupSidebar,
  hidesAnswer,
  nextLocalMidnight,
  orderProjects,
  sidebarGroups,
  type ChatGroup,
  type ChatNode,
  type SidebarGroup
} from '@app/features/chat/chatGroups'

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0): number =>
  new Date(y, m, d, h, min, s).getTime()

const chat = (
  id: string,
  updatedAt: number,
  branchedFrom?: string,
  filed: Pick<ChatItem, 'pinnedAt' | 'archivedAt' | 'projectId' | 'activeRun'> = {}
): ChatItem => ({
  id,
  title: id,
  titleSource: 'auto',
  model: 'tiny',
  updatedAt,
  activeRun: null,
  ...(branchedFrom === undefined ? {} : { branchedFrom: { chatId: branchedFrom, title: branchedFrom } }),
  ...filed
})

const now = at(2026, 10, 18, 15, 30)

/** The groups of chats when there are no projects. */
const groupChats = (chats: ChatItem[], time: number): ChatGroup[] => groupSidebar(chats, [], time).groups

/** The sidebar's groups that have chats, in the sidebar's order. */
const filled = (chats: ChatItem[], projects: ProjectItem[] = []): SidebarGroup[] => {
  const all = sidebarGroups(chats, projects)
  return [all.pinned, ...all.projects, all.chats, all.archived].filter((group) => group.families.length > 0)
}

const idsOf = (updatedAt: number): string | undefined => groupChats([chat('c', updatedAt)], now)[0]?.id

describe('the groups', () => {
  it.each([
    ['00:00 today', at(2026, 10, 18), 'today'],
    ['23:59 yesterday', at(2026, 10, 17, 23, 59), 'week'],
    ['00:00 seven days ago', at(2026, 10, 11), 'week'],
    ['a minute before that', at(2026, 10, 10, 23, 59), 'older'],
    ['after now', now + 3_600_000, 'today']
  ])('puts a chat from %s in %s', (_name, updatedAt, group) => {
    expect(idsOf(updatedAt)).toBe(group)
  })

  it('leaves out empty groups and keeps the input order inside a group', () => {
    const groups = groupChats(
      [chat('a', at(2026, 10, 18, 9)), chat('b', 2), chat('c', at(2026, 10, 18, 8)), chat('d', 1)],
      now
    )
    expect(groups.map((g) => [g.id, g.label, g.families.map((f) => f.chat.id)])).toEqual([
      ['today', 'Today', ['a', 'c']],
      ['older', 'Older', ['b', 'd']]
    ])
  })
})

describe('the trees', () => {
  const today = at(2026, 10, 18, 9)
  type Shape = [string, Shape[]]
  const shapeOf = (node: ChatNode): Shape => [node.chat.id, node.branches.map(shapeOf)]
  const trees = (chats: ChatItem[]): [string, Shape][] =>
    filled(chats).flatMap((g) => g.families.map((f): [string, Shape] => [g.id, shapeOf(f)]))

  it('puts a branch under its source', () => {
    expect(trees([chat('b', today, 'a'), chat('a', today - 1)])).toEqual([['chats', ['a', [['b', []]]]]])
  })

  it('makes a branch of a branch a child of its own source, not of the root', () => {
    expect(trees([chat('c', today, 'b'), chat('b', today - 1, 'a'), chat('a', today - 2)])).toEqual([
      ['chats', ['a', [['b', [['c', []]]]]]]
    ])
  })

  it('keeps every level of a chain five deep', () => {
    const chain = [chat('e', 5, 'd'), chat('d', 4, 'c'), chat('c', 3, 'b'), chat('b', 2, 'a'), chat('a', 1)]
    expect(trees(chain)).toEqual([['chats', ['a', [['b', [['c', [['d', [['e', []]]]]]]]]]]])
  })

  it('orders siblings and trees by their subtree newest time, ties in the input order', () => {
    const chats = [
      chat('s', today - 5),
      chat('x', today - 4, 's'),
      chat('y', today - 3, 's'),
      chat('deep', today, 'x'),
      chat('t', today - 1),
      chat('u', today - 1)
    ]
    expect(trees(chats)).toEqual([
      [
        'chats',
        [
          's',
          [
            ['x', [['deep', []]]],
            ['y', []]
          ]
        ]
      ],
      ['chats', ['t', []]],
      ['chats', ['u', []]]
    ])
  })

  it('orders a tree by its newest member', () => {
    expect(trees([chat('b', today, 'a'), chat('a', 0)])).toEqual([['chats', ['a', [['b', []]]]]])
  })

  it('makes a branch whose source is not in the list a root', () => {
    expect(trees([chat('b', today, 'gone')])).toEqual([['chats', ['b', []]]])
  })

  it('shows two chats naming each other as source once each', () => {
    expect(trees([chat('a', today, 'b'), chat('b', today - 1, 'a')])).toEqual([
      ['chats', ['a', []]],
      ['chats', ['b', []]]
    ])
  })
})

describe('pinned and archived chats', () => {
  const today = at(2026, 10, 18, 9)
  type Shape = [string, Shape[]]
  const shapeOf = (node: ChatNode): Shape => [node.chat.id, node.branches.map(shapeOf)]
  const groups = (chats: ChatItem[]): [string, Shape[]][] =>
    filled(chats).map((g) => [g.id, g.families.map(shapeOf)])

  it('lists Pinned, Chats and Archived in that order', () => {
    const chats = [
      chat('gone', today, undefined, { archivedAt: 1 }),
      chat('old', 0),
      chat('week', at(2026, 10, 15)),
      chat('now', today),
      chat('kept', 0, undefined, { pinnedAt: 1 })
    ]
    expect(filled(chats).map((g) => [g.id, g.label])).toEqual([
      ['pinned', 'Pinned'],
      ['chats', 'Chats'],
      ['archived', 'Archived']
    ])
  })

  it('sorts pinned chats by pinnedAt, whatever their updatedAt', () => {
    const chats = [chat('a', today, undefined, { pinnedAt: 1 }), chat('b', 0, undefined, { pinnedAt: 2 })]
    expect(groups(chats)).toEqual([
      [
        'pinned',
        [
          ['b', []],
          ['a', []]
        ]
      ]
    ])
  })

  it('takes an unpinned branch along with its pinned source', () => {
    expect(groups([chat('b', today, 'a'), chat('a', 0, undefined, { pinnedAt: 1 })])).toEqual([
      ['pinned', [['a', [['b', []]]]]]
    ])
  })

  it("files a pinned branch outside its source's tree, the source in Chats", () => {
    expect(groups([chat('b', 0, 'a', { pinnedAt: 1 }), chat('a', today)])).toEqual([
      ['pinned', [['b', []]]],
      ['chats', [['a', []]]]
    ])
  })

  it('puts a branch of an archived source at the top level by its own time', () => {
    expect(groups([chat('a', today, undefined, { archivedAt: 1 }), chat('b', 0, 'a')])).toEqual([
      ['chats', [['b', []]]],
      ['archived', [['a', []]]]
    ])
  })

  it('puts an archived branch at the top level of Archived', () => {
    expect(groups([chat('b', today, 'a', { archivedAt: 1 }), chat('a', today)])).toEqual([
      ['chats', [['a', []]]],
      ['archived', [['b', []]]]
    ])
  })

  it('nests an archived branch under its archived source', () => {
    const chats = [chat('b', today, 'a', { archivedAt: 2 }), chat('a', 0, undefined, { archivedAt: 1 })]
    expect(groups(chats)).toEqual([['archived', [['a', [['b', []]]]]]])
  })

  it('sorts archived chats by archivedAt', () => {
    const chats = [chat('a', today, undefined, { archivedAt: 1 }), chat('b', 0, undefined, { archivedAt: 2 })]
    expect(groups(chats)).toEqual([
      [
        'archived',
        [
          ['b', []],
          ['a', []]
        ]
      ]
    ])
  })
})

describe('projects', () => {
  const today = at(2026, 10, 18, 9)
  const project = (id: string, createdAt = 0): ProjectItem => ({ id, name: id, instructions: '', createdAt })
  type Shape = [string, Shape[]]
  const shapeOf = (node: ChatNode): Shape => [node.chat.id, node.branches.map(shapeOf)]
  const sidebar = (
    chats: ChatItem[],
    projects: ProjectItem[]
  ): { projects: [string, Shape[]][]; groups: [string, Shape[]][] } => {
    const all = sidebarGroups(chats, projects)
    return {
      projects: all.projects.map((group) => [group.id, group.families.map(shapeOf)]),
      groups: [all.pinned, all.chats, all.archived]
        .filter((group) => group.families.length > 0)
        .map((group) => [group.id, group.families.map(shapeOf)])
    }
  }

  it('puts the chats of a project under it, newest first, and the others in the groups', () => {
    const chats = [
      chat('a', today - 2, undefined, { projectId: 'p' }),
      chat('b', today, 'a', { projectId: 'p' }),
      chat('c', today - 1, undefined, { projectId: 'p' }),
      chat('d', today)
    ]
    expect(sidebar(chats, [project('p')])).toEqual({
      projects: [
        [
          'p',
          [
            ['a', [['b', []]]],
            ['c', []]
          ]
        ]
      ],
      groups: [['chats', [['d', []]]]]
    })
  })

  it.each<[string, string | undefined, string | undefined]>([
    ['in another project', 'p', 'q'],
    ['in none', 'p', undefined],
    ['in a project, its source in none', undefined, 'p']
  ])('puts a branch %s outside the tree of its source', (_name, ofSource, ofBranch) => {
    const chats = [
      chat('a', today, undefined, { projectId: ofSource }),
      chat('b', today, 'a', { projectId: ofBranch })
    ]
    const { projects, groups } = sidebar(chats, [project('p', 2), project('q', 1)])
    const placeOf = (id: string): string[] =>
      [...projects, ...groups]
        .filter(([, trees]) => trees.some(([root]) => root === id))
        .map(([name]) => name)

    expect(placeOf('a')).toEqual([ofSource ?? 'chats'])
    expect(placeOf('b')).toEqual([ofBranch ?? 'chats'])
  })

  it('files a pinned chat of a project in Pinned with its branches, an archived one in Archived', () => {
    const chats = [
      chat('a', today, undefined, { projectId: 'p', pinnedAt: 1 }),
      chat('b', today, 'a', { projectId: 'p' }),
      chat('c', today, undefined, { projectId: 'p', archivedAt: 1 }),
      chat('d', today, 'c', { projectId: 'p' })
    ]
    expect(sidebar(chats, [project('p')])).toEqual({
      projects: [['p', [['d', []]]]],
      groups: [
        ['pinned', [['a', [['b', []]]]]],
        ['archived', [['c', []]]]
      ]
    })
  })

  it('orders the projects by their newest chat, or by when they were made', () => {
    const chats = [
      chat('a', 50, undefined, { projectId: 'old' }),
      chat('b', 300, undefined, { projectId: 'archived', archivedAt: 1 }),
      chat('c', 200, undefined, { projectId: 'pinned', pinnedAt: 1 })
    ]
    const projects = [project('old', 900), project('empty', 250), project('pinned'), project('archived')]
    expect(sidebar(chats, projects).projects.map(([id]) => id)).toEqual([
      'archived',
      'empty',
      'pinned',
      'old'
    ])
  })

  it('leaves a chat of a project that is not in the list in Chats, with its branches', () => {
    const chats = [chat('a', today, undefined, { projectId: 'gone' }), chat('b', today, 'a')]
    expect(sidebar(chats, [project('p')])).toEqual({
      projects: [['p', []]],
      groups: [['chats', [['a', [['b', []]]]]]]
    })
  })
})

describe('orderProjects', () => {
  const project = (id: string, createdAt = 0): ProjectItem => ({ id, name: id, instructions: '', createdAt })
  const idsIn = (chats: ChatItem[], projects: ProjectItem[]): string[] =>
    orderProjects(chats, projects).map(({ id }) => id)

  it('puts the project with the newest chat first', () => {
    const chats = [
      chat('a', 10, undefined, { projectId: 'p' }),
      chat('b', 30, undefined, { projectId: 'q' }),
      chat('c', 20, undefined, { projectId: 'p' })
    ]
    expect(idsIn(chats, [project('p'), project('q')])).toEqual(['q', 'p'])
  })

  it('counts a pinned and an archived chat', () => {
    const chats = [
      chat('a', 10, undefined, { projectId: 'p' }),
      chat('b', 30, undefined, { projectId: 'q', archivedAt: 1 }),
      chat('c', 20, undefined, { projectId: 'r', pinnedAt: 1 })
    ]
    expect(idsIn(chats, [project('p'), project('r'), project('q')])).toEqual(['q', 'r', 'p'])
  })

  it('places a project without chats by when it was made', () => {
    const chats = [chat('a', 10, undefined, { projectId: 'p' }), chat('b', 30, undefined, { projectId: 'q' })]
    expect(idsIn(chats, [project('p', 900), project('q'), project('empty', 20)])).toEqual(['q', 'empty', 'p'])
  })

  it('keeps the order of the list on a tie', () => {
    const chats = [chat('a', 10, undefined, { projectId: 'p' })]
    expect(idsIn(chats, [project('q', 10), project('p'), project('r', 10)])).toEqual(['q', 'p', 'r'])
  })
})

describe('sidebarGroups', () => {
  it('puts old and new chats in one group, newest first', () => {
    const chats = [chat('old', 1), chat('new', now), chat('week', now - 4 * 24 * 3_600_000)]

    expect(filled(chats).map((g) => [g.id, g.families.map((f) => f.chat.id)])).toEqual([
      ['chats', ['new', 'week', 'old']]
    ])
  })
})

describe('hidesAnswer', () => {
  const running = { activeRun: { id: 'r', state: 'running' } } as const
  const queued = { activeRun: { id: 'r', state: 'queued' } } as const
  const interrupted = { activeRun: { id: 'r', state: 'interrupted' } } as const

  it.each<[string, ChatItem[], string | undefined, boolean]>([
    ['a running branch', [chat('b', 1, 'a', running), chat('a', 2)], undefined, true],
    ['a queued chat', [chat('a', 1, undefined, queued)], undefined, true],
    ['the open chat itself', [chat('a', 1, undefined, running)], 'a', false],
    ['an interrupted chat', [chat('a', 1, undefined, interrupted)], undefined, false]
  ])('is right for %s', (_name, chats, open, hidden) => {
    expect(hidesAnswer(sidebarGroups(chats, []).chats, open)).toBe(hidden)
  })
})

describe('nextLocalMidnight', () => {
  it('is a second later at 23:59:59', () => {
    const t = at(2026, 10, 18, 23, 59, 59)
    expect(nextLocalMidnight(t)).toBe(t + 1000)
  })

  it('is a day later at 00:00:00', () => {
    expect(nextLocalMidnight(at(2026, 10, 18))).toBe(at(2026, 10, 19))
  })
})
