import { Fragment, useCallback, useId, useState } from 'react'
import { ChevronRight, Lock } from 'lucide-react'
import { HfFileGroups } from './HfFileGroups'
import { repoFacts } from './hfText'
import { Fold } from '@app/ui/Fold'
import type { Repo } from '@app/core/generated'

interface HfRepoRowProps {
  repo: Repo
  open: boolean
  onToggle: () => void
}

/** One Hugging Face repo on a 52px button: its name and tags over its facts; a click unfolds its files. */
export function HfRepoRow({ repo, open, onToggle }: HfRepoRowProps): React.JSX.Element {
  const facts = useId()
  // Read once: the age of a result need not tick while the list is open.
  const [now] = useState(() => Date.now())
  // The listing's tags (it adds Vision) show on the row once the files have been read.
  const [listed, setListed] = useState<string[]>([])
  const onTags = useCallback((tags: string[]) => setListed(tags), [])
  const tags = [...repo.tags, ...listed.filter((tag) => !repo.tags.includes(tag))]
  return (
    <li className="flex flex-col">
      <button
        type="button"
        aria-label={`Files in ${repo.owner}/${repo.name}${repo.gated ? ', gated' : ''}`}
        aria-expanded={open}
        aria-describedby={facts}
        onClick={onToggle}
        className="group -mx-2.5 flex h-[52px] w-[calc(100%+20px)] items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-hover-fill focus-visible:bg-focus-fill focus-visible:outline-hidden"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2.5">
            <span className="min-w-0 fade-cut text-[13.5px]" title={repo.id}>
              {repo.name}
            </span>
            {repo.gated && <Lock aria-hidden className="size-3 shrink-0 text-muted-foreground" />}
            {tags.length > 0 && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {tags.map((tag, index) => (
                  <Fragment key={tag}>
                    {index > 0 && <span aria-hidden> · </span>}
                    <span>{tag}</span>
                  </Fragment>
                ))}
              </span>
            )}
          </span>
          <span id={facts} title={repoFacts(repo, now)} className="fade-cut text-xs text-muted-foreground">
            {repoFacts(repo, now)}
          </span>
        </span>
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-90"
        />
      </button>
      <Fold open={open}>
        {open ? <HfFileGroups owner={repo.owner} name={repo.name} onTags={onTags} /> : null}
      </Fold>
    </li>
  )
}
