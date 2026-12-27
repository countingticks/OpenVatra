import { describe, expect, it } from 'vitest'
import type { ChatItem, ProjectItem } from '@app/core/generated'
import {
  hidesAnswer,
  orderProjects,
  parseSorts,
  sidebarGroups,
  sortKeysOf,
  sortOf,
  type ChatNode,
  type SidebarGroup,
  type StoredSorts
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
  createdAt: 0,
  updatedAt,
  activeRun: null,
  ...(branchedFrom === undefined ? {} : { branchedFrom: { chatId: branchedFrom, title: branchedFrom } }),
  ...filed
})

const now = at(2026, 10, 18, 15, 30)

/** The sidebar's groups that have chats, in the sidebar's order. */
const filled = (chats: ChatItem[], projects: ProjectItem[] = [], sorts: StoredSorts = {}): SidebarGroup[] => {
  const all = sidebarGroups(chats, projects, sorts)
  return [all.pinned, ...all.projects, all.chats, all.archived].filter((group) => group.families.length > 0)
}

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
    const all = sidebarGroups(chats, projects, {})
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

describe("orderProjects in the user's own order", () => {
  const project = (id: string, createdAt = 0): ProjectItem => ({ id, name: id, instructions: '', createdAt })

  it('keeps it whatever the chats do, with new projects above and deleted ones left out', () => {
    const chats = [chat('a', 900, undefined, { projectId: 'q' })]
    const projects = [project('p'), project('q'), project('new', 5), project('newer', 9)]

    expect(orderProjects(chats, projects, ['p', 'gone', 'q']).map(({ id }) => id)).toEqual([
      ...['newer', 'new'],
      ...['p', 'q']
    ])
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
    expect(hidesAnswer(sidebarGroups(chats, [], {}).chats, open)).toBe(hidden)
  })
})

describe('the sorts of a group', () => {
  const titled = (
    id: string,
    title: string,
    createdAt: number,
    updatedAt: number,
    extra: { pinnedAt?: number; archivedAt?: number; projectId?: string; branchedFrom?: string } = {}
  ): ChatItem => {
    const { branchedFrom, ...filed } = extra
    return { ...chat(id, updatedAt, branchedFrom, filed), title, createdAt }
  }
  const ids = (nodes: ChatNode[]): string[] => nodes.map((node) => node.chat.id)
  const sorted = (chats: ChatItem[], sorts: StoredSorts, group = 'chats'): string[] =>
    ids(filled(chats, [], sorts).find((g) => g.id === group)!.families)

  // By last activity b, c, a; by creation a, c, b; by name c, a, b.
  const three = [titled('a', 'Banana', 3, 1), titled('b', 'Cherry', 1, 3), titled('c', 'Apple', 2, 2)]

  it.each<[StoredSorts, string[]]>([
    [{}, ['b', 'c', 'a']],
    [{ chats: 'used' }, ['b', 'c', 'a']],
    [{ chats: 'created' }, ['a', 'c', 'b']],
    [{ chats: 'name' }, ['c', 'a', 'b']]
  ])('orders Chats by %o', (sorts, expected) => {
    expect(sorted(three, sorts)).toEqual(expected)
  })

  it.each<[string, StoredSorts, string]>([
    ['chats', {}, 'used'],
    ['chats', { chats: 'created' }, 'created'],
    ['chats', { chats: 'name' }, 'name'],
    ['pinned', {}, 'filed'],
    ['pinned', { pinned: 'used' }, 'used'],
    ['pinned', { pinned: 'created' }, 'created'],
    ['pinned', { pinned: 'name' }, 'name'],
    ['archived', {}, 'filed']
  ])('keeps the input order of ties in %s with %o (%s)', (group, sorts) => {
    const filed = group === 'pinned' ? { pinnedAt: 7 } : group === 'archived' ? { archivedAt: 7 } : {}
    const tied = ['z', 'x', 'y'].map((id) => titled(id, 'Same', 1, 1, filed))
    expect(sorted(tied, sorts, group)).toEqual(['z', 'x', 'y'])
  })

  it('keeps the input order of pinned chats filed at once, whatever their activity', () => {
    const chats = [titled('old', 'Old', 1, 1, { pinnedAt: 7 }), titled('new', 'New', 2, 2, { pinnedAt: 7 })]
    expect(sorted(chats, {}, 'pinned')).toEqual(['old', 'new'])
  })

  it('orders names A to Z, without regard to case and accents first, with numbers by value', () => {
    const chats = ['Zebra', 'apple', 'Item 10', 'Item 2', 'Éclair'].map((title) => titled(title, title, 0, 0))
    expect(sorted(chats, { chats: 'name' })).toEqual(['apple', 'Éclair', 'Item 2', 'Item 10', 'Zebra'])
  })

  it.each<[StoredSorts, string[]]>([
    [{ chats: 'used' }, ['a', 'b']],
    [{ chats: 'created' }, ['b', 'a']],
    [{ chats: 'name' }, ['b', 'a']]
  ])('by %o looks at the root for created and name, at the newest branch for used', (sorts, expected) => {
    const chats = [
      titled('a', 'Delta', 1, 1),
      titled('a1', 'Alpha', 10, 10, { branchedFrom: 'a' }),
      titled('b', 'Charlie', 2, 5)
    ]
    expect(sorted(chats, sorts)).toEqual(expected)
  })

  // By last activity y, z, x; by creation x, z, y; by name z, x, y.
  const branches = (root: { pinnedAt?: number; archivedAt?: number }): ChatItem[] => [
    titled('root', 'Root', 0, 0, root),
    ...(
      [
        ['x', 'Banana', 3, 1],
        ['y', 'Cherry', 1, 3],
        ['z', 'Apple', 2, 2]
      ] as const
    ).map(([id, title, createdAt, updatedAt]) =>
      titled(id, title, createdAt, updatedAt, {
        branchedFrom: 'root',
        ...(root.archivedAt === undefined ? {} : { archivedAt: root.archivedAt })
      })
    )
  ]

  it.each<[string, { pinnedAt?: number; archivedAt?: number }, StoredSorts, string[]]>([
    ['chats', {}, { chats: 'name' }, ['z', 'x', 'y']],
    ['chats', {}, { chats: 'created' }, ['x', 'z', 'y']],
    ['pinned', { pinnedAt: 7 }, {}, ['y', 'z', 'x']],
    ['archived', { archivedAt: 7 }, {}, ['y', 'z', 'x']]
  ])('orders the branches in %s filed %o with %o', (group, root, sorts, expected) => {
    const found = filled(branches(root), [], sorts).find((g) => g.id === group)!
    expect(ids(found.families[0]!.branches)).toEqual(expected)
  })

  it.each(['pinned', 'archived'] as const)('orders %s by the date filed, or by the three others', (group) => {
    const at = (when: number): { pinnedAt: number } | { archivedAt: number } =>
      group === 'pinned' ? { pinnedAt: when } : { archivedAt: when }
    // Filed a, b, c; by last activity b, c, a; by creation c, a, b; by name c, b, a.
    const chats = [
      titled('a', 'Cherry', 2, 1, at(30)),
      titled('b', 'Banana', 1, 3, at(20)),
      titled('c', 'Apple', 3, 2, at(10))
    ]
    expect(sorted(chats, {}, group)).toEqual(['a', 'b', 'c'])
    expect(sorted(chats, { [group]: 'used' }, group)).toEqual(['b', 'c', 'a'])
    expect(sorted(chats, { [group]: 'created' }, group)).toEqual(['c', 'a', 'b'])
    expect(sorted(chats, { [group]: 'name' }, group)).toEqual(['c', 'b', 'a'])
  })

  it('leaves the order of the projects as it is', () => {
    const projects = ['p1', 'p2'].map((id) => ({ id, name: id, instructions: '', createdAt: 0 }))
    const chats = [
      titled('one', 'Zulu', 9, 1, { projectId: 'p1' }),
      titled('two', 'Alpha', 1, 2, { projectId: 'p2' })
    ]
    for (const key of ['used', 'created', 'name'] as const) {
      const all = sidebarGroups(chats, projects, { p1: key, p2: key })
      expect(all.projects.map((group) => group.id)).toEqual(['p2', 'p1'])
    }
  })

  it.each<[string, string[]]>([
    ['pinned', ['filed', 'used', 'created', 'name']],
    ['archived', ['filed', 'used', 'created', 'name']],
    ['chats', ['used', 'created', 'name']],
    ['p1', ['used', 'created', 'name']]
  ])('offers %s the sorts %o, the first as its default', (id, keys) => {
    expect(sortKeysOf(id)).toEqual(keys)
    expect(sortOf(id, {})).toBe(keys[0])
  })

  it.each<[string | null, StoredSorts]>([
    [null, {}],
    ['{"p1":', {}],
    ['["name"]', {}],
    ['"name"', {}],
    ['{"chats":"date","p1":"name"}', { p1: 'name' }],
    ['{"pinned":"filed","p1":"created","p2":"used"}', { p1: 'created', p2: 'used' }]
  ])('reads the stored sorts %s as %o', (raw, expected) => {
    expect(parseSorts(raw)).toEqual(expected)
  })
})
