import { useId, useState } from 'react'
import { updateSearchSettings } from '@app/core/searchSettings'
import { siteName } from '@app/lib/siteName'
import { useCommitOnUnmount } from '@app/lib/useCommitOnUnmount'
import { useAppDispatch } from '@app/store/hooks'
import { Label } from '@app/ui/label'
import { showMessage } from '@app/ui/messages'

const maxSites = 200

/** The sites the text names, without repeats, or what is wrong with it. */
function parse(text: string): { list: string[] } | { problem: string } {
  const list = new Set<string>()
  for (const entry of text.split(/[\s,]+/).filter(Boolean)) {
    const site = siteName(entry)
    if (site === null) return { problem: `"${entry}" isn't a site. Enter one like example.com.` }
    list.add(site)
  }
  return list.size > maxSites ? { problem: `Block at most ${maxSites} sites.` } : { list: [...list] }
}

/** The sites web searches leave out, one per line, saved when the box is left. */
export function BlockedSites({ sites }: { sites: readonly string[] }): React.JSX.Element {
  const dispatch = useAppDispatch()
  const value = sites.join('\n')
  const [draft, setDraft] = useState<{ text: string; from: string } | null>(null)
  const [focused, setFocused] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const ids = { field: useId(), hint: useId() }
  // As in InstructionsField: the draft stands while the box is focused or until the saved list moves on.
  const text = draft !== null && (focused || draft.from === value) ? draft.text : value

  // Taken away while edited: what leaving the box does, but the row is gone, so a refusal is a message.
  const noteUnsaved = useCommitOnUnmount((typed) => {
    if (typed === value) return
    const parsed = parse(typed)
    if ('problem' in parsed) {
      return showMessage({ text: `Blocked sites weren't saved. ${parsed.problem}`, error: true })
    }
    if (parsed.list.join('\n') === value) return
    dispatch(updateSearchSettings({ blockedDomains: parsed.list })).catch(() =>
      showMessage({ text: "Blocked sites weren't saved.", error: true })
    )
  })

  function commit(): void {
    noteUnsaved(null)
    if (text === value) return setDraft(null)
    const parsed = parse(text)
    if ('problem' in parsed) return setProblem(parsed.problem)
    setProblem(null)
    if (parsed.list.join('\n') === value) return setDraft(null)
    dispatch(updateSearchSettings({ blockedDomains: parsed.list })).then(
      // Text typed since then stays.
      () => setDraft((now) => (now?.text === text ? null : now)),
      () => setProblem("Couldn't save. Try again.")
    )
  }

  return (
    <div className="flex flex-col gap-2 border-b border-border pt-2 pb-3.5">
      <div className="flex flex-col">
        <Label htmlFor={ids.field} className="text-sm">
          Blocked sites
        </Label>
        <p id={ids.hint} className="text-[12.5px] text-muted-foreground">
          Web searches leave out these sites and their subdomains, one per line
        </p>
      </div>
      <textarea
        id={ids.field}
        value={text}
        spellCheck={false}
        aria-describedby={ids.hint}
        onFocus={() => setFocused(true)}
        onChange={(event) => {
          setProblem(null)
          noteUnsaved(event.target.value)
          setDraft({ text: event.target.value, from: value })
        }}
        onBlur={() => {
          setFocused(false)
          commit()
        }}
        className="block max-h-[260px] min-h-[64px] w-full resize-y rounded-md border border-input bg-transparent px-2.5 py-1.5 text-[13px] leading-[1.6] outline-none field-sizing-content"
      />
      {problem !== null && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}
