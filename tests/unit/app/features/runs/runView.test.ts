import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  Attachment,
  Event,
  RunSnapshot,
  SchedState,
  Transcript,
  TranscriptItem
} from '@app/core/generated'
import {
  answerEnd,
  answerState,
  applyRunEvent,
  chatFiles,
  chatIdOf,
  compactable,
  emptyTranscript,
  estimateTokens,
  firstInputs,
  lastAnswerSeq,
  messagesAfter,
  runIdOf,
  runView,
  waitingLine,
  type AnswerState,
  type LiveAnswer,
  type RunView,
  type TranscriptEntry
} from '@app/features/runs'

/** One of core's replay fixtures, numbered as the log would: line i gets seq i + 1. */
function fixture(name: string): Event[] {
  return readFileSync(resolve('core/internal/run/testdata', `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => ({ ...(JSON.parse(line) as Event), seq: i + 1, v: 1, time: 0 }))
}

const fold = (events: Event[], from: Transcript = emptyTranscript): Transcript =>
  events.reduce(applyRunEvent, from)

/** Entries reduced to what a reader sees: kind and its words. */
function shown(entries: TranscriptEntry[]): string[] {
  return entries.map((entry) => {
    switch (entry.kind) {
      case 'input':
        return `input ${entry.text.slice(0, 2)}${entry.queued ? ' (queued)' : ''}`
      case 'answer':
        return `answer ${entry.parts.map((part) => part.text).join('|')}`
      case 'notice':
        return entry.notice === 'failed' ? `failed ${entry.error.code}` : 'interrupted'
      default:
        return entry.kind
    }
  })
}

const run = (overrides: Partial<RunSnapshot> = {}): RunSnapshot => ({
  id: 'r1',
  chatId: 'c1',
  state: 'running',
  profile: 'chat',
  model: 'tiny',
  seq: 1,
  error: null,
  ...overrides
})

describe('runView while summarising after an answer', () => {
  const asked: TranscriptItem = { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'A' }
  const answered: TranscriptItem = {
    kind: 'answer',
    seq: 2,
    runId: 'r1',
    time: 0,
    parts: [{ kind: 'text', text: 'a' }],
    partial: false
  }
  const view = (items: TranscriptItem[], active: RunSnapshot | null, compacting?: boolean): string[] =>
    runView(
      { ...emptyTranscript, items, runs: active ? [active] : [run({ state: 'done' })], activeRun: active },
      compacting
    ).entries.map((entry) => entry.kind)

  it('puts the line after the answer of the running run, only while compacting', () => {
    expect(view([asked, answered], run(), true)).toEqual(['input', 'answer', 'summarising'])
    expect(view([asked, answered], run())).toEqual(['input', 'answer'])
  })

  it('puts the line before an input sent meanwhile and its live entry', () => {
    const next: TranscriptItem = { kind: 'input', seq: 3, runId: 'r1', time: 0, text: 'B' }

    expect(view([asked, answered, next], run(), true)).toEqual([
      'input',
      'answer',
      'summarising',
      'input',
      'live'
    ])
  })

  it('shows one line when a compact request is already pending', () => {
    const request: TranscriptItem = {
      kind: 'compact',
      seq: 3,
      runId: 'r1',
      time: 0,
      compactState: 'pending'
    }
    const kinds = view([asked, answered, request], run(), true)

    expect(kinds.filter((kind) => kind === 'summarising')).toHaveLength(1)
  })

  it.each([
    ['an interrupted run', run({ state: 'interrupted' })],
    ['a queued run', run({ state: 'queued' })],
    ['no active run', null]
  ])('shows no line with %s', (_, active) => {
    expect(view([asked, answered], active, true)).not.toContain('summarising')
  })

  it('shows no line for a run without an answer', () => {
    expect(view([asked], run(), true)).toEqual(['input', 'live'])
  })
})

describe('chatFiles', () => {
  const file = (id: string, kind: Attachment['kind']): Attachment => ({
    id,
    kind,
    mime: kind === 'image' ? 'image/png' : 'text/plain',
    name: `${id}.file`,
    size: 1,
    tokens: 1
  })
  const [notes, photo, table] = [file('notes', 'text'), file('photo', 'image'), file('table', 'text')]
  const input = (seq: number, attachments: Attachment[]): TranscriptItem => ({
    kind: 'input',
    seq,
    runId: `r${seq}`,
    time: 0,
    text: 'A',
    attachments
  })

  it('lists each file once, in the order sent, images included', () => {
    const items = [input(1, [notes, photo]), input(2, []), input(3, [table, notes])]

    expect(chatFiles(runView({ ...emptyTranscript, items }).entries)).toEqual([notes, photo, table])
  })
})

describe('runView over core replay fixtures', () => {
  it('send_done: the input, then the answer with its reasoning; nothing live', () => {
    const view = runView(fold(fixture('send_done')))

    expect(view.entries).toMatchObject([
      { kind: 'input', text: 'hi', queued: false },
      {
        kind: 'answer',
        parts: [
          { kind: 'reasoning', text: 'think' },
          { kind: 'text', text: 'Hello' }
        ]
      }
    ])
    expect(view.entries.some((entry) => entry.kind === 'live')).toBe(false)
    expect(view.activeRun).toBeNull()
  })

  it('queued_input: each answer follows its own input, though "two" came before "one!"', () => {
    const view = runView(fold(fixture('queued_input')))

    expect(shown(view.entries)).toEqual(['input on', 'answer one!', 'input tw', 'answer two!'])
  })

  it('stop_partial: the answer is partial, not failed, with no notice', () => {
    const view = runView(fold(fixture('stop_partial')))

    expect(view.entries).toMatchObject([{ kind: 'input' }, { kind: 'answer', partial: true, failed: false }])
    expect(view.entries).toHaveLength(2)
  })

  it('fail_midway: the cut-off answer is failed and a failed notice follows', () => {
    const view = runView(fold(fixture('fail_midway')))

    expect(view.entries).toMatchObject([
      { kind: 'input' },
      { kind: 'answer', partial: true, failed: true },
      { kind: 'notice', notice: 'failed', error: { code: 'backend_failed' } }
    ])
  })

  it('interrupted: the input, then an interrupted notice', () => {
    const view = runView(fold(fixture('interrupted')))

    expect(shown(view.entries)).toEqual(['input hi', 'interrupted'])
    expect(view.activeRun?.state).toBe('interrupted')
  })

  it('compact: run4 shows its summary before its input', () => {
    const events = fixture('compact')
    const view = runView(fold(events))

    expect(shown(view.entries.filter((entry) => entry.runId === 'run4'))).toEqual([
      'summary',
      'input q4',
      'answer a4'
    ])
  })

  it.each(['send_done', 'fail_midway', 'compact', 'regenerate', 'stop_partial'])(
    'the %s events leave the context as it was',
    (name) => {
      const from = { ...emptyTranscript, context: { ...emptyTranscript.context, used: 1234 } }

      expect(fold(fixture(name), from).context).toBe(from.context)
    }
  )

  it('compact_now: run5 shows "summarising" until its summary arrives', () => {
    const events = fixture('compact_now')
    const started = events.findIndex((event) => event.type === 'run.started' && event.stream === 'run:run5')
    const during = runView(fold(events.slice(0, started + 1)))
    const after = fold(events)
    const summary = runView(after).entries.find((entry) => entry.kind === 'summary')

    expect(during.entries.at(-1)).toMatchObject({ kind: 'summarising', runId: 'run5' })
    expect(runView(after).entries.some((entry) => entry.kind === 'summarising')).toBe(false)
    expect(summary).toMatchObject({ tokensBefore: 109, tokensAfter: 87, firstKeptSeq: 14 })
  })

  it('overflow_fail: run3 ends with a failed notice and has no answer', () => {
    const view = runView(fold(fixture('overflow_fail')))

    expect(shown(view.entries.filter((entry) => entry.runId === 'run3'))).toEqual([
      'summary',
      'input q3',
      'failed context_exceeded'
    ])
  })

  it('folding a fixture twice gives the same transcript as once', () => {
    const events = fixture('queued_input')

    expect(fold([...events, ...events])).toEqual(fold(events))
  })
})

describe('runView', () => {
  it('puts the live answer under the first unanswered input of the running run, and queues the rest', () => {
    const transcript: Transcript = {
      seq: 4,
      items: [
        { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'A' },
        { kind: 'answer', seq: 2, runId: 'r1', time: 0, parts: [{ kind: 'text', text: 'a' }] },
        { kind: 'input', seq: 3, runId: 'r1', time: 0, text: 'B' },
        { kind: 'input', seq: 4, runId: 'r1', time: 0, text: 'C' }
      ],
      runs: [run()],
      activeRun: run(),
      context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
    }

    expect(shown(runView(transcript).entries)).toEqual([
      'input A',
      'answer a',
      'input B',
      'live',
      'input C (queued)'
    ])
  })

  it("input and answer entries carry the item's time", () => {
    const transcript: Transcript = {
      seq: 2,
      items: [
        { kind: 'input', seq: 1, runId: 'r1', time: 1111, text: 'A' },
        { kind: 'answer', seq: 2, runId: 'r1', time: 2222, parts: [{ kind: 'text', text: 'a' }] }
      ],
      runs: [run({ state: 'done' })],
      activeRun: null,
      context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
    }

    expect(runView(transcript).entries).toMatchObject([
      { kind: 'input', time: 1111 },
      { kind: 'answer', time: 2222 }
    ])
  })

  it('regenerate: the retracted run leaves the transcript and the new run shows', () => {
    const view = runView(fold(fixture('regenerate')))

    expect(shown(view.entries)).toEqual(['input q1', 'answer a1', 'input q2', 'answer a2 again'])
    expect(view.entries.map((entry) => entry.runId)).toEqual(['run1', 'run1', 'run3', 'run3'])
  })

  it('title: after the answer and before run.finished there is no live entry', () => {
    const events = fixture('title')
    const beforeFinish = events.slice(
      0,
      events.findIndex((e) => e.type === 'run.finished')
    )
    const view = runView(fold(beforeFinish))

    expect(view.activeRun).not.toBeNull()
    expect(shown(view.entries)).toEqual(['input Ho', 'answer Lifetimes are scopes.'])
  })
})

describe('firstInputs and messagesAfter', () => {
  const context = {
    used: 0,
    size: 0,
    parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 }
  }
  const text = [{ kind: 'text' as const, text: 'a' }]

  it('the first input of each run is first; an input queued into a run is not', () => {
    const view = runView({
      seq: 3,
      items: [
        { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'A' },
        { kind: 'input', seq: 2, runId: 'r1', time: 0, text: 'B' },
        { kind: 'input', seq: 3, runId: 'r2', time: 0, text: 'C' }
      ],
      runs: [run({ id: 'r1', state: 'done' }), run({ id: 'r2', state: 'done' })],
      activeRun: null,
      context
    })

    expect(firstInputs(view.entries)).toEqual(new Set(['seq:1', 'seq:3']))
  })

  it('messages after an input count inputs and answers only', () => {
    const failed = run({ id: 'r2', state: 'failed', error: { code: 'boom', message: 'x' } })
    const view = runView({
      seq: 5,
      items: [
        { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'A' },
        { kind: 'answer', seq: 2, runId: 'r1', time: 0, parts: text },
        { kind: 'summary', seq: 3, runId: 'r2', time: 0, text: 's' },
        { kind: 'input', seq: 4, runId: 'r2', time: 0, text: 'C' },
        { kind: 'answer', seq: 5, runId: 'r2', time: 0, parts: text, partial: true, failed: true }
      ],
      runs: [run({ id: 'r1', state: 'done' }), failed],
      activeRun: null,
      context
    })

    expect(view.entries.map((entry) => entry.kind)).toEqual([
      'input',
      'answer',
      'summary',
      'input',
      'answer',
      'notice'
    ])
    expect(messagesAfter(view.entries, 'seq:1')).toBe(3)
    expect(messagesAfter(view.entries, 'seq:4')).toBe(1)
    expect(messagesAfter(view.entries, 'seq:99')).toBe(0)
  })
})

describe('applyRunEvent', () => {
  const started: Transcript = {
    seq: 3,
    items: [
      { kind: 'input', seq: 2, runId: 'r1', time: 0, text: 'A' },
      { kind: 'answer', seq: 3, runId: 'r1', time: 0, parts: [{ kind: 'text', text: 'a' }], partial: false }
    ],
    runs: [run()],
    activeRun: run(),
    context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
  }

  it('a failed run.finished after a complete answer leaves that answer not failed', () => {
    const failed = applyRunEvent(started, {
      type: 'run.finished',
      stream: 'run:r1',
      seq: 4,
      v: 1,
      time: 0,
      data: { chatId: 'c1', state: 'failed', error: { code: 'backend_failed', message: 'It stopped.' } }
    })

    expect(runView(failed).entries).toMatchObject([
      { kind: 'input' },
      { kind: 'answer', failed: false },
      { kind: 'notice', notice: 'failed' }
    ])
  })

  it("an input's quote comes from the item, and from input.received", () => {
    const at = (data: object): Event =>
      ({ type: 'input.received', stream: 'run:r1', seq: 4, v: 1, time: 0, data }) as Event
    const item = { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'A' } as const
    const quote = (t: Transcript): unknown => {
      const found = runView(t).entries.find((e) => e.kind === 'input')
      return found?.kind === 'input' ? found.quotes : undefined
    }
    expect(
      quote({ ...emptyTranscript, items: [{ ...item, quotes: [{ text: 'q' }, { text: 'r' }] }] })
    ).toEqual([{ text: 'q' }, { text: 'r' }])
    expect(quote({ ...emptyTranscript, items: [item] })).toEqual([])
    expect(quote(fold([at({ chatId: 'c1', requestId: 'x', text: 'B', quotes: [{ text: 'q2' }] })]))).toEqual([
      { text: 'q2' }
    ])
    expect(quote(fold([at({ chatId: 'c1', requestId: 'x', text: 'B' })]))).toEqual([])
  })

  it("an input's prompts come from the item, and from input.received", () => {
    const at = (data: object): Event =>
      ({ type: 'input.received', stream: 'run:r1', seq: 4, v: 1, time: 0, data }) as Event
    const item = { kind: 'input', seq: 1, runId: 'r1', time: 0, text: '/a' } as const
    const prompts = [
      { name: 'a', text: 'first' },
      { name: 'b', text: 'second' }
    ]
    const named = (t: Transcript): unknown => {
      const found = runView(t).entries.find((e) => e.kind === 'input')
      return found?.kind === 'input' ? found.prompts : undefined
    }
    expect(named({ ...emptyTranscript, items: [{ ...item, prompts }] })).toEqual(prompts)
    expect(named({ ...emptyTranscript, items: [item] })).toEqual([])
    expect(named(fold([at({ chatId: 'c1', requestId: 'x', text: '/a', prompts })]))).toEqual(prompts)
    expect(named(fold([at({ chatId: 'c1', requestId: 'x', text: 'B' })]))).toEqual([])
  })

  it("an input's files come from the item, and from input.received", () => {
    const files = [
      { id: 'a1', kind: 'text', mime: 'text/plain', name: 'a.txt', size: 10, tokens: 100 },
      { id: 'a2', kind: 'text', mime: 'text/plain', name: 'b.txt', size: 10, tokens: 50 }
    ] as const
    const at = (data: object): Event =>
      ({ type: 'input.received', stream: 'run:r1', seq: 4, v: 1, time: 0, data }) as Event
    const item = { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'A' } as const
    const attached = (t: Transcript): unknown => {
      const found = runView(t).entries.find((e) => e.kind === 'input')
      return found?.kind === 'input' ? found.attachments : undefined
    }
    expect(attached({ ...emptyTranscript, items: [{ ...item, attachments: [...files] }] })).toEqual(files)
    expect(attached({ ...emptyTranscript, items: [item] })).toEqual([])

    const folded = fold([at({ chatId: 'c1', requestId: 'x', text: 'B', attachments: [...files] })])
    expect(attached(folded)).toEqual(files)
  })

  it("items added from events carry the event's time", () => {
    const at = (type: string, seq: number, time: number, data: object): Event =>
      ({ type, stream: 'run:r1', seq, v: 1, time, data }) as Event
    const stats = { promptTokens: 1, answerTokens: 1, contextSize: 0, exact: true }

    const folded = fold(
      [
        at('input.received', 4, 1000, { chatId: 'c1', requestId: 'x', text: 'B' }),
        at('message.completed', 5, 2000, { chatId: 'c1', parts: [], stats, partial: false }),
        at('compaction.completed', 6, 3000, {
          chatId: 'c1',
          firstKeptSeq: 4,
          summary: 's',
          tokensBefore: 100,
          tokensAfter: 20
        })
      ],
      started
    )

    expect(folded.items.slice(2).map((item) => [item.kind, item.time])).toEqual([
      ['input', 1000],
      ['answer', 2000],
      ['summary', 3000]
    ])
  })

  it('a turn.retracted at or below the transcript seq changes nothing', () => {
    const stale: Event = {
      type: 'turn.retracted',
      stream: 'chat:c1',
      seq: 3,
      v: 1,
      time: 0,
      data: { runId: 'r1' }
    }

    expect(applyRunEvent(started, stale)).toBe(started)
  })

  describe('links', () => {
    const links = [{ from: 0, to: 1, attachmentId: 'a1', page: 2, at: 10, len: 7, text: 'A thing' }]
    const linked = (seq: number, answer: number): Event => ({
      type: 'answer.linked',
      stream: 'run:r1',
      seq,
      v: 1,
      time: 0,
      data: { chatId: 'c1', seq: answer, links }
    })
    const linksOf = (transcript: Transcript): unknown[] =>
      runView(transcript).entries.flatMap((entry) => (entry.kind === 'answer' ? [entry.links] : []))

    it("come from the transcript's item, and are empty without any", () => {
      const items = started.items.map((item) => (item.kind === 'answer' ? { ...item, links } : item))

      expect(linksOf({ ...started, items })).toEqual([links])
      expect(linksOf(started)).toEqual([[]])
    })

    it('come from answer.linked, also after the run finished', () => {
      const finished = applyRunEvent(started, {
        type: 'run.finished',
        stream: 'run:r1',
        seq: 4,
        v: 1,
        time: 0,
        data: { chatId: 'c1', state: 'done' }
      })

      expect(linksOf(applyRunEvent(started, linked(4, 3)))).toEqual([links])
      expect(linksOf(applyRunEvent(finished, linked(5, 3)))).toEqual([links])
      expect(chatIdOf(linked(4, 3))).toBe('c1')
    })

    it.each([
      ['of an unknown answer', started, 99],
      ['of an input', started, 2],
      ['of a retracted turn', { ...started, items: [] }, 3]
    ])('%s only move the seq', (_name, transcript, answer) => {
      const next = applyRunEvent(transcript, linked(4, answer))

      expect(next).toEqual({ ...transcript, seq: 4 })
    })

    it('at or below the transcript seq change nothing', () => {
      expect(applyRunEvent(started, linked(3, 3))).toBe(started)
    })
  })

  describe('search', () => {
    const stats = {
      promptTokens: 10,
      answerTokens: 2,
      exact: true,
      tokensPerSecond: 0,
      firstTokenMs: 0,
      durationMs: 0,
      contextSize: 4096,
      reasoningMs: 0
    }
    const search = { queries: ['q'], sources: [] }
    const done = (partial: boolean): Transcript =>
      applyRunEvent(started, {
        type: 'message.completed',
        stream: 'run:r1',
        seq: 4,
        v: 1,
        time: 0,
        data: {
          chatId: 'c1',
          parts: [
            { kind: 'search', text: '', search },
            { kind: 'text', text: 'Hi' }
          ],
          stats,
          partial
        }
      } as Event)

    it('message.completed moves its search part onto the item, leaving the text part', () => {
      const item = done(false).items.at(-1)

      expect(item?.search).toEqual(search)
      expect(item?.parts).toEqual([{ kind: 'text', text: 'Hi' }])
    })

    it('a stopped answer keeps its search the same way', () => {
      const item = done(true).items.at(-1)

      expect(item).toMatchObject({ partial: true, search, parts: [{ kind: 'text' }] })
    })

    it('an answer item with a search gives an entry with it; one without gives null', () => {
      const items: TranscriptItem[] = [
        { kind: 'answer', seq: 1, runId: 'r1', time: 0, parts: [], search },
        { kind: 'answer', seq: 2, runId: 'r2', time: 0, parts: [] }
      ]
      const entries = runView({ ...emptyTranscript, items }).entries

      expect(entries).toMatchObject([
        { kind: 'answer', search },
        { kind: 'answer', search: null }
      ])
    })
  })

  it('an ephemeral message.delta returns the very same object', () => {
    const delta: Event = { type: 'message.delta', stream: 'run:r1', v: 1, time: 0, data: { text: 'x', n: 1 } }

    expect(applyRunEvent(started, delta)).toBe(started)
  })
})

describe('event routing', () => {
  const event = (type: string, stream: string, data: object): Event =>
    ({ type, stream, seq: 1, v: 1, time: 0, data }) as Event

  it.each([
    [event('run.queued', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('input.received', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('message.completed', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('compaction.completed', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('compact.requested', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('compaction.failed', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('compaction.skipped', 'run:r1', { chatId: 'c1' }), 'c1', 'r1'],
    [event('message.delta', 'run:r1', { text: 'x', n: 1 }), null, 'r1'],
    [event('chat.model', 'chat:c2', { model: 'tiny' }), 'c2', null],
    [event('turn.retracted', 'chat:c2', { runId: 'r1' }), 'c2', null],
    [event('chat.project', 'chat:c2', { projectId: 'p1' }), 'c2', null],
    [event('chat.deleted', 'system', { chatId: 'c3' }), 'c3', null],
    [event('project.deleted', 'system', { projectId: 'p1' }), null, null],
    [event('model.state', 'system', { models: [] }), null, null]
  ])('%#: %o belongs to chat %s, run %s', (e, chat, runId) => {
    expect(chatIdOf(e)).toBe(chat)
    expect(runIdOf(e)).toBe(runId)
  })

  it('estimates tokens as core does', () => {
    expect(estimateTokens('abcdefg')).toBe(2)
    expect(estimateTokens('1234567')).toBe(7)
    expect(estimateTokens('日本語')).toBe(2)
    expect(estimateTokens('a1')).toBe(2)
  })
})

describe('answerState and waitingLine', () => {
  const live = (text: string, reasoning: string, extra: Partial<LiveAnswer> = {}): LiveAnswer => ({
    text,
    reasoning,
    n: 1,
    reasoningAt: null,
    ...extra
  })
  const waiting: SchedState = {
    holder: 'r9',
    waiting: [{ runId: 'r1', why: 'another chat is answering' }]
  }
  const searching = live('', '', { search: { stage: 'searching', pages: 1 } })

  it.each<
    [
      string,
      RunSnapshot | null,
      LiveAnswer | undefined,
      SchedState | null,
      boolean,
      number | null,
      AnswerState,
      string | null
    ]
  >([
    ['no run', null, undefined, null, false, null, { state: 'idle' }, null],
    ['interrupted', run({ state: 'interrupted' }), undefined, null, false, null, { state: 'idle' }, null],
    [
      'queued, waiting for the lease',
      run({ state: 'queued' }),
      undefined,
      waiting,
      false,
      null,
      { state: 'loading' },
      'Waiting: another chat is answering'
    ],
    [
      'queued and not waiting',
      run({ state: 'queued' }),
      undefined,
      null,
      false,
      null,
      { state: 'thinking' },
      null
    ],
    ['running, model loading', run(), undefined, null, true, null, { state: 'loading' }, 'Loading tiny…'],
    ['running, reasoning only', run(), live('', 'hmm'), null, true, null, { state: 'thinking' }, null],
    ['running, text', run(), live('Hi', ''), null, false, null, { state: 'streaming' }, null],
    ['searching', run(), searching, null, false, null, { state: 'thinking' }, null],
    ['reading 0.42', run(), live('', ''), null, false, 0.42, { state: 'loading', progress: 0.42 }, null],
    ['reading 1', run(), live('', ''), null, false, 1, { state: 'thinking' }, null],
    ['reading 0.42 with text', run(), live('Hi', ''), null, false, 0.42, { state: 'streaming' }, null]
  ])('%s', (_name, activeRun, answer, sched, modelLoading, reading, state, line) => {
    const input = { activeRun, live: answer, hasLiveEntry: true, sched, modelLoading, reading }
    expect(answerState(input)).toEqual(state)
    expect(waitingLine({ activeRun, live: answer, sched, model: 'tiny', modelLoading })).toBe(line)
  })

  it('a running run without a live entry is idle', () => {
    const input = { activeRun: run(), sched: null, modelLoading: true, reading: 0.5, hasLiveEntry: false }
    expect(answerState({ ...input, live: live('Hi', '') })).toEqual({ state: 'idle' })
    expect(answerState({ ...input, live: undefined })).toEqual({ state: 'idle' })
  })
})

describe('answerEnd', () => {
  /** The view after the first `count` events of a fixture. */
  const after = (name: string, count: number): RunView => runView(fold(fixture(name).slice(0, count)))

  it('a finished answer is done', () => {
    expect(answerEnd(after('send_done', 5), after('send_done', 6))).toBe('done')
  })

  it('the run.finished after it is nothing new', () => {
    expect(answerEnd(after('send_done', 6), after('send_done', 7))).toBeNull()
  })

  it('a stopped answer is neither', () => {
    expect(answerEnd(after('stop_partial', 5), after('stop_partial', 6))).toBeNull()
  })

  it('a failed run is failed, once its notice is there', () => {
    expect(answerEnd(after('fail_midway', 5), after('fail_midway', 6))).toBeNull()
    expect(answerEnd(after('fail_midway', 6), after('fail_midway', 7))).toBe('failed')
  })

  it('a failure without any answer is failed', () => {
    const events = fixture('overflow_fail')
    const last = events.length
    expect(answerEnd(runView(fold(events.slice(0, last - 1))), runView(fold(events)))).toBe('failed')
  })

  it('an answer followed by the next message being answered is nothing', () => {
    expect(answerEnd(after('queued_input', 6), after('queued_input', 7))).toBeNull()
    expect(answerEnd(after('queued_input', 7), after('queued_input', 8))).toBe('done')
  })

  it('a failed compaction is not a failed answer', () => {
    const notice: TranscriptEntry = {
      kind: 'notice',
      key: 'compact:1',
      runId: 'r1',
      notice: 'failed',
      error: { code: 'backend_failed', message: 'x' },
      compact: true
    }
    const before = after('send_done', 5)
    expect(answerEnd(before, { ...before, entries: [notice] })).toBeNull()
  })

  it('either side missing is nothing', () => {
    expect(answerEnd(null, after('send_done', 6))).toBeNull()
    expect(answerEnd(after('send_done', 5), null)).toBeNull()
  })
})

describe('compact runs', () => {
  const queued = (action?: 'compact'): Event =>
    ({
      type: 'run.queued',
      stream: 'run:r1',
      seq: 1,
      v: 1,
      time: 0,
      data: { chatId: 'c1', model: 'tiny', origin: 'user', profile: 'chat', requestId: 'q', action }
    }) as Event
  const base = (): Transcript => ({ ...emptyTranscript })

  it('run.queued puts the action on the run; an ask run has none', () => {
    const compact = applyRunEvent(base(), queued('compact'))
    const ask = applyRunEvent(base(), { ...queued(), data: { ...queued().data, action: undefined } } as Event)

    expect(compact.activeRun?.action).toBe('compact')
    expect(compact.runs[0].action).toBe('compact')
    expect(ask.activeRun).not.toHaveProperty('action')
  })

  it('an input received while it compacts goes between "summarising" and the live answer', () => {
    const transcript: Transcript = {
      ...base(),
      seq: 2,
      items: [
        { kind: 'compact', seq: 1, runId: 'r1', time: 0, compactState: 'pending' },
        { kind: 'input', seq: 2, runId: 'r1', time: 0, text: 'more' }
      ],
      runs: [run({ action: 'compact' })],
      activeRun: run({ action: 'compact' })
    }

    expect(runView(transcript).entries.map((entry) => entry.kind)).toEqual(['summarising', 'input', 'live'])
  })

  it.each([
    ['compact', true],
    ['ask', false]
  ] as const)('a failed %s run has a notice with compact %s', (kind, compact) => {
    const failed = run({
      state: 'failed',
      error: { code: 'backend_failed', message: 'x' },
      ...(kind === 'compact' ? { action: 'compact' as const } : {})
    })
    const transcript: Transcript = {
      ...base(),
      items: [{ kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'hi' }],
      runs: [failed]
    }

    expect(runView(transcript).entries.at(-1)).toMatchObject({ kind: 'notice', notice: 'failed', compact })
  })

  it('a compact-only run with no items shows nothing, failed or not', () => {
    const failed = run({
      id: 'r1',
      seq: 1,
      state: 'failed',
      action: 'compact',
      error: { code: 'backend_failed', message: 'x' }
    })
    const ask = run({ id: 'r2', seq: 2, state: 'done' })
    const transcript: Transcript = {
      ...base(),
      items: [
        { kind: 'input', seq: 3, runId: 'r2', time: 0, text: 'again' },
        { kind: 'answer', seq: 4, runId: 'r2', time: 0, parts: [{ kind: 'text', text: 'a' }] }
      ],
      runs: [failed, ask]
    }

    expect(shown(runView(transcript).entries)).toEqual(['input ag', 'answer a'])
  })

  const inputs = (n: number, from = 1): Transcript['items'] =>
    Array.from({ length: n }, (_, i) => ({
      kind: 'input' as const,
      seq: from + i,
      runId: 'r1',
      time: 0,
      text: 'q'
    }))
  const summary = (seq: number, firstKeptSeq: number): Transcript['items'][number] => ({
    kind: 'summary',
    seq,
    runId: 'r1',
    time: 0,
    text: 's',
    firstKeptSeq
  })

  it.each([
    ['three inputs', inputs(3), false],
    ['four inputs', inputs(4), true],
    ['a summary leaving three inputs', [...inputs(4), summary(5, 2)], false],
    ['a summary leaving four inputs', [...inputs(5), summary(6, 2)], true]
  ])('compactable: %s', (_name, items, expected) => {
    const view = runView({ ...base(), items, runs: [run({ state: 'done' })], activeRun: null })

    expect(compactable(view)).toBe(expected)
  })
})

describe('lastAnswerSeq', () => {
  const answerAt = (seq: number, extra: Partial<TranscriptItem> = {}): TranscriptItem => ({
    kind: 'answer',
    seq,
    runId: 'r1',
    time: 0,
    parts: [{ kind: 'text', text: 'a' }],
    ...extra
  })
  const inputAt = (seq: number): TranscriptItem => ({ kind: 'input', seq, runId: 'r1', time: 0, text: 'q' })
  const summaryAt = (seq: number): TranscriptItem => ({
    kind: 'summary',
    seq,
    runId: 'r1',
    time: 0,
    text: 's',
    firstKeptSeq: 1
  })

  it.each<[string, TranscriptItem[], number | null]>([
    ['no entries', [], null],
    ['two answers', [inputAt(1), answerAt(2), inputAt(3), answerAt(4)], 4],
    ['a failed last answer', [inputAt(1), answerAt(2), inputAt(3), answerAt(4, { failed: true })], 2],
    ['only failed answers', [inputAt(1), answerAt(2, { failed: true })], null],
    ['a partial answer', [inputAt(1), answerAt(2, { partial: true })], 2],
    ['a summary after the last answer', [inputAt(1), answerAt(2), summaryAt(3)], 2]
  ])('lastAnswerSeq: %s', (_name, items, expected) => {
    const view = runView({ ...emptyTranscript, items, runs: [run({ state: 'done' })], activeRun: null })

    expect(lastAnswerSeq(view)).toBe(expected)
  })
})

describe('compact requests in the transcript', () => {
  const input = (seq: number, text: string): TranscriptItem => ({
    kind: 'input',
    seq,
    runId: 'r1',
    time: 0,
    text
  })
  const answer = (seq: number, text: string): TranscriptItem => ({
    kind: 'answer',
    seq,
    runId: 'r1',
    time: 0,
    parts: [{ kind: 'text', text }]
  })
  const request = (
    seq: number,
    compactState: 'pending' | 'done' | 'failed' | 'skipped',
    error?: { code: string; message: string }
  ): TranscriptItem => ({
    kind: 'compact',
    seq,
    runId: 'r1',
    time: 0,
    compactState,
    ...(error ? { error } : {})
  })
  const view = (items: TranscriptItem[], runs: RunSnapshot[]): RunView =>
    runView({ ...emptyTranscript, items, runs, activeRun: null })
  const at = (seq: number, type: string, data: object): Event =>
    ({ type, stream: 'run:r1', seq, v: 1, time: 0, data }) as Event
  const run5 = (t: Transcript): string[] =>
    shown(runView(t).entries.filter((entry) => entry.runId === 'run5'))

  it('compact_queued: the request waits after the answered input, and q6 follows it', () => {
    const events = fixture('compact_queued')
    const requested = events.findIndex((e) => e.type === 'compact.requested')
    const q6 = events.findIndex((e) => e.type === 'input.received' && (e.seq ?? 0) > requested + 1)

    expect(run5(fold(events.slice(0, requested + 1)))).toEqual(['input q5', 'live', 'summarising'])
    expect(run5(fold(events.slice(0, q6 + 1)))).toEqual([
      'input q5',
      'live',
      'summarising',
      'input q6 (queued)'
    ])
  })

  it('compact_queued, folded fully: the summary lands after a5, with no summarising line and no focus', () => {
    const entries = runView(fold(fixture('compact_queued'))).entries.filter((e) => e.runId === 'run5')

    expect(shown(entries)).toEqual(['input q5', 'answer a5', 'summary', 'input q6', 'answer a6'])
    expect(entries[2]).toMatchObject({ kind: 'summary', focus: null })
  })

  it('compact_now, folded to run.started of run5, still ends with summarising', () => {
    const events = fixture('compact_now')
    const started = events.findIndex((e) => e.type === 'run.started' && e.stream === 'run:run5')

    expect(runView(fold(events.slice(0, started + 1))).entries.at(-1)).toMatchObject({ kind: 'summarising' })
  })

  it('an automatic summary inside a run of inputs q1, q2 sits after a1 and before q2', () => {
    const summary: TranscriptItem = { kind: 'summary', seq: 3, runId: 'r1', time: 0, text: 's' }
    const items = [input(1, 'q1'), answer(2, 'a1'), summary, input(4, 'q2'), answer(5, 'a2')]

    expect(shown(view(items, [run({ state: 'done' })]).entries)).toEqual([
      'input q1',
      'answer a1',
      'summary',
      'input q2',
      'answer a2'
    ])
  })

  it('a failed request with an input behind it shows one failed notice between the pairs', () => {
    const failure = { code: 'summary_failed', message: "The earlier messages couldn't be summarised." }
    const items = [
      input(1, 'q1'),
      answer(2, 'a1'),
      request(3, 'failed', failure),
      input(4, 'q2'),
      answer(5, 'a2')
    ]
    const entries = view(items, [run({ state: 'done' })]).entries

    expect(shown(entries)).toEqual([
      'input q1',
      'answer a1',
      'failed summary_failed',
      'input q2',
      'answer a2'
    ])
    expect(entries[2]).toMatchObject({ notice: 'failed', compact: true })
  })

  it('a run that finished failed on its last request shows exactly one failed notice', () => {
    const failure = { code: 'summary_failed', message: 'x' }
    const items = [input(1, 'q1'), answer(2, 'a1'), request(3, 'failed', failure)]
    const failed = run({ state: 'failed', error: failure })

    expect(shown(view(items, [failed]).entries)).toEqual(['input q1', 'answer a1', 'failed summary_failed'])
  })

  it('a pending request in a run that is stopped shows no summarising line afterwards', () => {
    const queued = at(1, 'run.queued', {
      chatId: 'c1',
      model: 'tiny',
      origin: 'user',
      profile: 'chat',
      requestId: 'q'
    })
    const folded = fold([
      queued,
      at(2, 'input.received', { chatId: 'c1', requestId: 'q', text: 'hi' }),
      at(3, 'compact.requested', { chatId: 'c1' })
    ])
    expect(runView(folded).entries.some((e) => e.kind === 'summarising')).toBe(true)

    const stopped = applyRunEvent(folded, at(4, 'run.finished', { chatId: 'c1', state: 'stopped' }))

    expect(runView(stopped).entries.some((e) => e.kind === 'summarising')).toBe(false)
  })

  it('a compaction.completed without requestSeq leaves a pending request pending', () => {
    const folded = fold([
      at(1, 'compact.requested', { chatId: 'c1' }),
      at(2, 'compaction.completed', {
        chatId: 'c1',
        firstKeptSeq: 1,
        summary: 's',
        tokensBefore: 10,
        tokensAfter: 5
      })
    ])

    expect(folded.items[0]).toMatchObject({ kind: 'compact', compactState: 'pending' })
  })

  it('a request settles by its requestSeq: done with the focus on the summary, failed with its error', () => {
    const error = { code: 'summary_failed', message: 'x' }
    const done = fold([
      at(1, 'compact.requested', { chatId: 'c1', focus: 'dates' }),
      at(2, 'compaction.completed', {
        chatId: 'c1',
        firstKeptSeq: 1,
        requestSeq: 1,
        focus: 'dates',
        summary: 's',
        tokensBefore: 10,
        tokensAfter: 5
      })
    ])
    const failed = fold([
      at(1, 'compact.requested', { chatId: 'c1' }),
      at(2, 'compaction.failed', { chatId: 'c1', requestSeq: 1, error })
    ])

    expect(done.items).toMatchObject([
      { kind: 'compact', compactState: 'done', text: 'dates' },
      { kind: 'summary', focus: 'dates' }
    ])
    expect(failed.items[0]).toMatchObject({ compactState: 'failed', error })
  })
})
