import { useEffect, useId, useRef, useState } from 'react'
import type { PromptItem } from '@app/core/generated'
import type { SlashMenu, SlashRow } from './SlashMenu'
import { commandReason, matchCommands, slashOptionId, slashQuery, type SlashCommand } from './slashCommands'
import { matchPrompts, pickName, slashWord, type SlashWord } from './slashPrompts'

const rowKey = (row: SlashRow): string =>
  row.kind === 'command'
    ? `command:${row.command.name}`
    : row.kind === 'prompt'
      ? `prompt:${row.prompt.name}`
      : 'new'

/** Where the caret is; a word that is selected, as after an undo, has it at its end. */
const caretOf = (field: HTMLTextAreaElement): number =>
  field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd

/** The last change of the text by hand. */
interface Typed {
  text: string
  /** The `/word` the caret was in after it. */
  word: SlashWord | null
  /** Esc, or the caret left the word. */
  closed: boolean
}

export interface SlashMenuOptions {
  text: string
  field: React.RefObject<HTMLTextAreaElement | null>
  /** Offered while the text is nothing but a `/…`. */
  commands?: SlashCommand[]
  /** Saved prompts; undefined while they aren't known. */
  prompts?: readonly PromptItem[]
  onChange(next: string): void
  /** *New prompt…* was picked. */
  onNewPrompt?(): void
  /** The caret has just come into a `/word`: a moment to read the prompts again. */
  onSlash?(): void
}

export interface SlashMenuState {
  /** The menu's props; null while it is closed. */
  menu: React.ComponentProps<typeof SlashMenu> | null
  /** The menu shows a command with its focus: Enter gives it the text. */
  command: boolean
  /** What Enter does then, for a *Send* button; false when no command has the text. */
  runCommand(): boolean
  /** Called by the box on each change by hand, before its own state changes: only that opens the menu. */
  typed(field: HTMLTextAreaElement): void
  /** True when the menu took the key. */
  keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean
  /** Closes it: the box now holds another text, which may read the same. */
  close(): void
  fieldProps: Pick<
    React.ComponentProps<'textarea'>,
    | 'aria-autocomplete'
    | 'aria-controls'
    | 'aria-activedescendant'
    | 'onSelect'
    | 'onCompositionStart'
    | 'onCompositionEnd'
  >
}

/** The state and keys of the menu that opens while a `/word` is typed in a text box. */
export function useSlashMenu({
  text,
  field,
  commands = [],
  prompts,
  onChange,
  onNewPrompt,
  onSlash
}: SlashMenuOptions): SlashMenuState {
  const id = useId()
  const [last, setLast] = useState<Typed | null>(null)
  const [picked, setPicked] = useState<{ query: string; key: string } | null>(null)
  // While an input method composes, a click on a row does nothing, as no key does.
  const composing = useRef(false)

  // A text put in the box by anything else isn't the one that was typed.
  const open = last !== null && !last.closed && last.text === text
  const word = open ? last.word : null
  const query = open ? slashQuery(text) : null
  const args = query?.args ?? null
  const named = query === null ? [] : matchCommands(commands, query)
  // A command with its focus has the text to itself, wherever the caret is in it.
  const command = args !== null && named.length > 0
  const commandRows = (command || word !== null ? named : []).map((item): SlashRow => ({
    kind: 'command',
    command: item
  }))
  const promptRows = (command || word === null ? [] : matchPrompts(prompts ?? [], word.name)).map(
    (prompt): SlashRow => ({ kind: 'prompt', prompt })
  )
  const offersNew = word !== null && text === '/' && prompts?.length === 0 && onNewPrompt !== undefined
  const rows: SlashRow[] = [...commandRows, ...promptRows, ...(offersNew ? [{ kind: 'new' } as const] : [])]

  const queried = word?.name ?? ''
  const at = picked?.query === queried ? rows.findIndex((row) => rowKey(row) === picked.key) : -1
  const active = Math.max(at, 0)
  // The active row is remembered by what it is, so that a list read again doesn't move the choice.
  const activeKey = rows.length > 0 ? rowKey(rows[active]) : null
  if (activeKey === null ? picked !== null : picked?.query !== queried || picked.key !== activeKey) {
    setPicked(activeKey === null ? null : { query: queried, key: activeKey })
  }

  // Where a pick put the caret, after the render that shows the text.
  const [caretAt, setCaretAt] = useState<{ at: number } | null>(null)
  useEffect(() => {
    if (caretAt !== null) field.current?.setSelectionRange(caretAt.at, caretAt.at)
  }, [caretAt, field])

  const close = (): void => setLast(null)

  function typed(el: HTMLTextAreaElement): void {
    const next = slashWord(el.value, caretOf(el))
    const before = last?.text === text ? last.word : null
    if (next !== null && before === null) onSlash?.()
    setLast({ text: el.value, word: next, closed: false })
  }

  /** Puts a prompt's name in place of the word. */
  function insertName(name: string, at: SlashWord): void {
    const { from, to, insert, caret } = pickName(text, at, name)
    const el = field.current
    if (el) {
      el.focus()
      el.setSelectionRange(from, to)
      // Through the browser where it can, so that Ctrl+Z gives the word back. Its input event goes through `typed`.
      if (document.execCommand?.('insertText', false, insert)) {
        el.setSelectionRange(caret, caret)
        return
      }
    }
    onChange(text.slice(0, from) + insert + text.slice(to))
    setCaretAt({ at: caret })
  }

  function pick(row: SlashRow): void {
    if (composing.current) return
    if (row.kind === 'prompt') {
      if (word === null) return
      insertName(row.prompt.name, word)
    } else if (row.kind === 'new') {
      onChange('')
      onNewPrompt?.()
    } else {
      if (commandReason(row.command, args) !== null) return
      row.command.run(args?.trim() ?? '')
      onChange('')
    }
    // Last: before a full stop the caret is still in the name, and the next Enter must send.
    close()
  }

  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (rows.length === 0 || event.nativeEvent.isComposing) return false
    // With one row the arrows stay the caret's: the text may have several lines.
    if (rows.length > 1 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const step = event.key === 'ArrowDown' ? 1 : -1
      setPicked({ query: queried, key: rowKey(rows[(active + step + rows.length) % rows.length]) })
    } else if (event.key === 'Enter' && !event.shiftKey) {
      pick(rows[active])
    } else if (event.key === 'Escape') {
      setLast((now) => now && { ...now, closed: true })
    } else {
      return false
    }
    event.preventDefault()
    return true
  }

  function runCommand(): boolean {
    if (command) pick(rows[active])
    return command
  }

  return {
    menu: rows.length === 0 ? null : { id, rows, active, args: command ? args : null, onPick: pick },
    command,
    runCommand,
    typed,
    keyDown,
    close,
    fieldProps: {
      'aria-autocomplete': 'list',
      'aria-controls': rows.length > 0 ? id : undefined,
      'aria-activedescendant': rows.length > 0 ? slashOptionId(id, active) : undefined,
      onSelect: (event) => {
        if (word === null || command) return
        const el = event.currentTarget
        if (slashWord(el.value, caretOf(el))?.start === word.start) return
        setLast((now) => now && { ...now, closed: true })
      },
      onCompositionStart: () => (composing.current = true),
      onCompositionEnd: () => (composing.current = false)
    }
  }
}
