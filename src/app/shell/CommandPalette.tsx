// The Ctrl+K palette: one search box over chats, actions, the open chat's models and Settings. Rows come from here
// and from screens through the command registry; choosing one closes the palette first, then runs it.
import { useEffect, useId, useRef, useState } from 'react'
import { CheckIcon } from 'lucide-react'
import { useListChatsQuery, useListProjectsQuery, type ChatItem, type SnippetPart } from '@app/core/generated'
import { openNewChat, Snippet } from '@app/features/chat'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import {
  chatFound,
  navigated,
  paletteClosed,
  selectPaletteOpen,
  settingsOpened,
  settingsSections,
  sidebarToggled
} from '@app/store/uiSlice'
import { selectSettings, settingsChanged } from '@app/store/settingsSlice'
import type { Settings } from '@shared/settings'
import { useCommands } from '@app/ui/commands'
import {
  Combobox,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxList
} from '@app/ui/combobox'
import { Dialog, DialogContent } from '@app/ui/dialog'
import { shortcutLabel } from '@app/ui/Hint'
import { cn } from 'cn'
import { foundText } from './foundText'

/** How long typing pauses before core is asked to search. */
const searchDelayMs = 200
/** How many chats are listed while nothing is typed. */
const recentLimit = 8
/** How many more chats a search draws at a time: drawing all of them would make typing slow. */
const rowStep = 50

const groupNames = ['Chats', 'Actions', 'Models', 'Settings'] as const
type GroupName = (typeof groupNames)[number]

interface Row {
  key: string
  group: GroupName
  label: string
  shortcut?: string
  /** A quiet word where the shortcut would be. */
  note?: string
  /** The matching text of a chat found by its messages, on a second line. */
  snippet?: SnippetPart[]
  /** Why it can't run now, or null. */
  disabled: string | null
  current?: boolean
  run(): void
}

const themes: { value: Settings['theme']; label: string }[] = [
  { value: 'light', label: 'Theme: Light' },
  { value: 'dark', label: 'Theme: Dark' },
  { value: 'system', label: 'Theme: System' }
]

function matches(label: string, query: string): boolean {
  return label.toLowerCase().includes(query.toLowerCase())
}

export function CommandPalette(): React.JSX.Element {
  const open = useAppSelector(selectPaletteOpen)
  const dispatch = useAppDispatch()
  // A chosen row waits here until the dialog has closed and focus is back, so what it does with focus sticks.
  const pending = useRef<(() => void) | null>(null)
  const opener = useRef<Element | null>(null)

  function choose(row: Row): void {
    if (row.disabled !== null) return
    // The row already marked current has nothing to do but close.
    pending.current = row.current ? null : () => row.run()
    dispatch(paletteClosed())
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && dispatch(paletteClosed())}>
      <DialogContent
        showCloseButton={false}
        aria-label="Command palette"
        data-command-palette=""
        className="top-[15%] max-w-[560px] translate-y-0 gap-0 p-0 sm:max-w-[560px]"
        initialFocus={() => {
          opener.current = document.activeElement
          return true
        }}
        finalFocus={() => {
          // Base UI calls this as the dialog finishes closing. Focus goes back first, then the chosen row runs,
          // so Find's Esc returns here and an action that moves focus keeps it.
          const run = pending.current
          pending.current = null
          const back = opener.current
          if (back instanceof HTMLElement && back.isConnected) {
            back.focus()
            if (run) queueMicrotask(run)
            return false
          }
          if (run) setTimeout(run, 0)
          return true
        }}
      >
        <PaletteBody onChoose={choose} />
      </DialogContent>
    </Dialog>
  )
}

/** Mounted only while the palette is open, so every opening starts with an empty input. */
function PaletteBody({ onChoose }: { onChoose: (row: Row) => void }): React.JSX.Element {
  const dispatch = useAppDispatch()
  const theme = useAppSelector(selectSettings).theme
  const registered = useCommands()
  const [input, setInput] = useState('')
  const reasonId = useId()
  const query = input.trim()

  // The text core was last asked about, once typing paused. It only counts while it is still what is typed.
  const [asked, setAsked] = useState('')
  useEffect(() => {
    if (query.length < 2) return
    const timer = setTimeout(() => setAsked(query), searchDelayMs)
    return () => clearTimeout(timer)
  }, [query])
  const listed = useListChatsQuery({}).data?.chats ?? []
  const searching = query.length >= 2 && asked === query
  const search = useListChatsQuery({ q: asked }, { skip: !searching })
  const hits = searching ? search.currentData?.chats : undefined
  const failed = searching && search.isError
  const waiting = query.length >= 2 && hits === undefined && !failed
  const projects = useListProjectsQuery().data?.projects
  const projectNames = new Map(projects?.map((project) => [project.id, project.name]))
  const projectName = (chat: ChatItem): string | undefined => projectNames.get(chat.projectId ?? '')

  // Core matches titles and message text, so its hits are shown in its order. Events don't reach cached hits: the
  // full list says what a chat is now. Until they arrive (or if the request fails) the titles stand in.
  const byId = new Map(listed.map((chat) => [chat.id, chat]))
  const titled: { chat: ChatItem; snippet?: SnippetPart[] }[] =
    query === ''
      ? listed
          .filter((chat) => chat.archivedAt === undefined)
          .slice(0, recentLimit)
          .map((chat) => ({ chat }))
      : hits !== undefined
        ? hits.map((hit) => ({ chat: byId.get(hit.id) ?? hit, snippet: hit.snippet }))
        : listed.filter((chat) => matches(chat.title, query)).map((chat) => ({ chat }))
  // Core doesn't look at the names of projects: the chats of those that match come after its hits.
  const found = new Set(titled.map(({ chat }) => chat.id))
  const named =
    query === ''
      ? []
      : listed
          .filter((chat) => matches(projectName(chat) ?? '', query) && !found.has(chat.id))
          .map((chat) => ({ chat, snippet: undefined }))
  const chats = [...titled, ...named]

  // How many of them are drawn belongs to the text: another one starts over.
  const [drawn, setDrawn] = useState({ text: query, count: rowStep })
  if (drawn.text !== query) setDrawn({ text: query, count: rowStep })
  function drawMore(): void {
    if (drawn.count < chats.length) setDrawn({ text: query, count: drawn.count + rowStep })
  }

  const chatRows = chats.slice(0, drawn.count).map(({ chat, snippet }): Row => ({
    key: `chat:${chat.id}`,
    group: 'Chats',
    label: chat.title,
    note:
      [projectName(chat), chat.archivedAt === undefined ? undefined : 'Archived']
        .filter((part) => part !== undefined)
        .join(' · ') || undefined,
    snippet,
    disabled: null,
    run: () => {
      const text = foundText(snippet, query)
      dispatch(
        text === null ? navigated({ tab: 'chat', chatId: chat.id }) : chatFound({ chatId: chat.id, text })
      )
    }
  }))
  const all: Row[] = [
    ...chatRows,
    {
      key: 'new-chat',
      group: 'Actions',
      label: 'New chat',
      shortcut: 'Control+N',
      disabled: null,
      run: () => dispatch(openNewChat())
    },
    {
      key: 'new-temporary-chat',
      group: 'Actions',
      label: 'New temporary chat',
      shortcut: 'Control+Shift+N',
      disabled: null,
      run: () => dispatch(openNewChat(true))
    },
    {
      key: 'toggle-sidebar',
      group: 'Actions',
      label: 'Toggle sidebar',
      shortcut: 'Control+B',
      disabled: null,
      run: () => dispatch(sidebarToggled())
    },
    ...registered.map((command): Row => {
      return {
        key: `${command.group}:${command.id}`,
        group: command.group === 'models' ? 'Models' : 'Actions',
        label: command.label,
        shortcut: command.shortcut,
        disabled: command.disabled,
        current: command.current,
        run: () => command.run()
      }
    }),
    ...settingsSections.map((section): Row => ({
      key: `settings:${section}`,
      group: 'Settings',
      label: `Settings: ${section[0].toUpperCase()}${section.slice(1)}`,
      shortcut: section === 'general' ? 'Control+,' : undefined,
      disabled: null,
      run: () => dispatch(settingsOpened({ section }))
    })),
    ...themes.map((entry): Row => ({
      key: `theme:${entry.value}`,
      group: 'Settings',
      label: entry.label,
      disabled: null,
      current: entry.value === theme,
      run: () => dispatch(settingsChanged({ theme: entry.value }))
    }))
  ]
  // Chat rows are already chosen above (by core, or by title).
  const rows = all.filter((row) => row.group === 'Chats' || query === '' || matches(row.label, query))
  // With a text the commands come first: below every chat found they would be out of sight.
  const order = query === '' ? groupNames : [...groupNames.slice(1), groupNames[0]]
  const groups = order
    .map((name) => ({ name, rows: rows.filter((row) => row.group === name) }))
    .filter((group) => group.rows.length > 0)
  const ordered = groups.flatMap((group) => group.rows)

  return (
    <Combobox
      inline
      open
      // Base UI accepts 'always' (highlight on open and after every change) but types the prop as boolean.
      autoHighlight={'always' as unknown as boolean}
      filter={null}
      items={ordered}
      value={null}
      inputValue={input}
      onItemHighlighted={(value) => {
        const index = chatRows.findIndex((row) => row.key === (value as Row | undefined)?.key)
        if (index >= 0 && index >= chatRows.length - 10) drawMore()
      }}
      onInputValueChange={(next, details) => {
        // Choosing a row would fill the box with its label; the box is only ever what the person typed.
        if (details.reason === 'input-change') setInput(next)
      }}
    >
      <ComboboxInput aria-label="Search commands" placeholder="Type a command or search chats…" />
      <ComboboxList
        aria-label="Commands"
        className="max-h-[min(360px,calc(85vh-64px))] border-t"
        onScroll={(event) => {
          const list = event.currentTarget
          if (list.scrollHeight - list.clientHeight - list.scrollTop <= 400) drawMore()
        }}
      >
        {groups.map((group) => (
          <ComboboxGroup key={group.name}>
            <ComboboxGroupLabel>{group.name}</ComboboxGroupLabel>
            {group.rows.map((row) => {
              const describedBy = row.disabled === null ? undefined : `${reasonId}-${row.key}`
              return (
                <ComboboxItem
                  key={row.key}
                  value={row}
                  aria-disabled={row.disabled === null ? undefined : true}
                  aria-describedby={describedBy}
                  onClick={() => onChoose(row)}
                  className={cn('flex-wrap gap-y-0', row.disabled !== null && 'opacity-50')}
                >
                  <span title={row.label} className="min-w-0 flex-1 fade-cut">
                    {row.label}
                  </span>
                  {row.current ? (
                    <>
                      <CheckIcon aria-hidden />
                      <span className="sr-only">Current</span>
                    </>
                  ) : null}
                  {row.note ? (
                    <span title={row.note} className="max-w-[40%] fade-cut text-xs text-muted-foreground">
                      {row.note}
                    </span>
                  ) : null}
                  {row.shortcut ? (
                    <span className="text-xs text-muted-foreground">{shortcutLabel(row.shortcut)}</span>
                  ) : null}
                  {row.snippet !== undefined && row.snippet.length > 0 ? (
                    <span
                      title={row.snippet.map((part) => part.text).join('')}
                      className="basis-full fade-cut text-xs text-muted-foreground"
                    >
                      <Snippet parts={row.snippet} />
                    </span>
                  ) : null}
                  {row.disabled !== null ? (
                    <span id={describedBy} className="basis-full text-xs text-muted-foreground">
                      {row.disabled}
                    </span>
                  ) : null}
                </ComboboxItem>
              )
            })}
          </ComboboxGroup>
        ))}
      </ComboboxList>
      <ComboboxEmpty>{waiting ? null : failed ? "Chats couldn't be loaded" : 'No results'}</ComboboxEmpty>
    </Combobox>
  )
}
