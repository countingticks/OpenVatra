import {
  createContext,
  createElement,
  isValidElement,
  memo,
  useContext,
  useMemo,
  useRef,
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type ReactNode
} from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex, { type Options as RehypeKatexOptions } from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'
import { CopyButton } from '@app/ui/CopyButton'
import { Expandable } from '@app/ui/Expandable'
import { FreshParts } from '@app/ui/FreshParts'
import type { FreshText, TextPart } from '@app/ui/freshText'
import { mapMath, normalizeMath } from '@app/ui/normalizeMath'
import { freshTag, rehypeFresh } from '@app/ui/rehypeFresh'
import {
  markEndTag,
  markTag,
  rehypeMarks,
  type MarkEnd as MarkEndData,
  type MarkPiece,
  type TextMark
} from '@app/ui/rehypeMarks'
import { isWebUrl } from '@app/ui/webUrl'
import { endsInOpenFence, splitLive } from '@app/ui/splitLive'
import { blockClass, blockGroups } from '@app/ui/textBlocks'
import { cn } from '@app/lib/utils'

/** Language name from the `language-xyz` class that react-markdown puts on a fenced block's <code>. */
function languageOf(children: ReactNode): string {
  const code = children as ReactElement<{ className?: string }> | undefined
  return /language-([\w-]+)/.exec(code?.props?.className ?? '')?.[1] ?? 'text'
}

// False while an answer streams: a growing block is shown whole and collapses once the answer is finished.
const CollapsibleBlocks = createContext(true)

// The pages an answer's search found, or null when it didn't search. Read at render time, so an answer parsed once
// (cached by its text) still follows the sources it has now.
const AllowedLinks = createContext<ReadonlySet<string> | null>(null)

/** An address as compared against the sources: the fragment and a trailing slash don't make it another page. */
function pageKey(url: string): string {
  try {
    const page = new URL(url)
    page.hash = ''
    return page.href.replace(/\/$/, '')
  } catch {
    return url
  }
}

/** A link the model wrote: only http(s) opens, and in an answer that searched only the pages the search found. */
function ModelLink({ href, children }: { href: string | undefined; children: ReactNode }): React.JSX.Element {
  const allowed = useContext(AllowedLinks)
  if (!isWebUrl(href) || (allowed !== null && !allowed.has(pageKey(href)))) return <span>{children}</span>
  return (
    // target=_blank is what makes main's window-open handler send it to the default browser.
    <a href={href} target="_blank" rel="noreferrer" className={linkClass}>
      {children}
    </a>
  )
}

function CodeBlock({ children }: ComponentProps<'pre'>): React.JSX.Element {
  const pre = useRef<HTMLPreElement>(null)
  const collapsible = useContext(CollapsibleBlocks)
  const code = (
    <pre
      ref={pre}
      // Collapsed, the box scrolls both ways: the pre takes its content's width so its own x-scroll stays unused.
      className="overflow-x-auto p-3 font-mono text-[13px] leading-relaxed in-data-[state=collapsed]:w-max in-data-[state=collapsed]:min-w-full"
    >
      {children}
    </pre>
  )
  return (
    <div className="my-3 overflow-hidden rounded-lg border bg-code-block">
      <div className="flex items-center justify-between border-b px-3 py-1 text-xs text-muted-foreground">
        <span className="select-none">{languageOf(children)}</span>
        {/* Read the text from the DOM: the highlighted code is many nested spans, the DOM already joins them. */}
        <CopyButton text={() => pre.current?.textContent ?? ''} label="Copy code" />
      </div>
      {collapsible ? (
        <Expandable
          collapseOver={15}
          showLines={12}
          fade="var(--code-block)"
          className="font-mono text-[13px] leading-relaxed"
        >
          {code}
        </Expandable>
      ) : (
        code
      )}
    </div>
  )
}

const linkClass =
  'rounded-sm text-primary underline underline-offset-2 focus-visible:bg-focus-fill focus-visible:outline-hidden'

const components: Components = {
  pre: CodeBlock,
  // Inline code only: fenced blocks get their <code> styling from CodeBlock's <pre>.
  code: ({ className, children }) =>
    className ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{children}</code>
    ),
  a: ({ href, children }) => <ModelLink href={href}>{children}</ModelLink>,
  // Remote images are never loaded (CSP, and a tracking-pixel risk): show a link to them instead.
  img: ({ src, alt }) => {
    const url = typeof src === 'string' ? src : undefined
    return isWebUrl(url) ? <ModelLink href={url}>{alt || url}</ModelLink> : <span>{alt || url}</span>
  },
  p: ({ children }) => <p className="my-3 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <h1 className="mt-5 mb-2 text-xl font-semibold">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-5 mb-2 text-lg font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-4 mb-1 font-semibold">{children}</h3>,
  h4: ({ children }) => <h4 className="mt-4 mb-1 font-semibold">{children}</h4>,
  ul: ({ children }) => <ul className="my-3 list-disc pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal pl-6">{children}</ol>,
  li: ({ children }) => <li className="my-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>
  ),
  hr: () => <hr className="my-5" />,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b px-3 py-1.5 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5">{children}</td>
}

/** A text node with fresh words in it. */
function FreshNode({ node }: { node?: { data?: { parts?: TextPart[] } } }): React.JSX.Element | null {
  const parts = node?.data?.parts
  return parts ? <FreshParts parts={parts} /> : null
}

/** Draws a marked stretch. One mark can come in several pieces; `first` and `last` are true for its ends only. */
type MarkComponent = ComponentType<MarkPiece & { children: ReactNode }>

// Read at render time, like AllowedLinks: the cached tree holds only which mark a piece belongs to.
const MarkContext = createContext<MarkComponent | undefined>(undefined)

function MarkNode({
  node,
  children
}: {
  node?: { data?: MarkPiece }
  children?: ReactNode
}): React.ReactNode {
  const Mark = useContext(MarkContext)
  if (!Mark || !node?.data) return children
  const props = { ...node.data, children }
  // createElement: in JSX the lint rule takes a component read from a context for one made during render.
  return createElement(Mark, props)
}

const MarkEndContext = createContext<ComponentType<MarkEndData> | undefined>(undefined)

function MarkEndNode({ node }: { node?: { data?: MarkEndData } }): React.ReactNode {
  const MarkEnd = useContext(MarkEndContext)
  if (!MarkEnd || !node?.data) return null
  return createElement(MarkEnd, node.data)
}

const markComponents = { ...components, [markTag]: MarkNode, [markEndTag]: MarkEndNode } as Components

// Components is typed by HTML's own tags; the cast lets ours in.
const freshComponents = { ...components, [freshTag]: FreshNode } as Components

// Module-level so the arrays aren't new objects on every streamed word.
// normalizeMath leaves only `$$…$$` as math, so remark-math's single-dollar form stays off (prices are text).
const remarkPlugins: NonNullable<Options['remarkPlugins']> = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: false }]
]
// rehype-katex never throws on bad TeX (its own default). trust: false keeps \href, \url and \includegraphics from making links or images out of model text.
const katexOptions: RehypeKatexOptions = {
  strict: 'ignore',
  trust: false,
  maxExpand: 1000
}
// Raw HTML is deliberately not enabled (no rehype-raw): react-markdown then shows `<script>` as plain text.
// KaTeX goes first, so highlight never sees `language-math` code.
const rehypePlugins: NonNullable<Options['rehypePlugins']> = [[rehypeKatex, katexOptions], rehypeHighlight]
// Stable identity so a memoized chunk with an open fence still skips re-renders.
const mathOnly: NonNullable<Options['rehypePlugins']> = [[rehypeKatex, katexOptions]]

// The parsed output of recent finished answers. Parsing a long answer takes hundreds of milliseconds; the output is
// a pure function of the text and its marks (plugins and components never change), so reopening a chat reuses it.
const parsedLimit = 32
const parsed = new Map<string, ReactElement>()

/** Marks as one string, "from-to" by a space: equal for equal marks, whatever array they come in. */
const placesOf = (marks: readonly TextMark[]): string =>
  marks.map(({ from, to }) => `${from}-${to}`).join(' ')

function parsedAnswer(text: string, places: string, everywhere: boolean): ReactElement {
  const key = places === '' ? text : `${everywhere ? 'everywhere ' : ''}${places}\0${text}`
  const hit = parsed.get(key)
  if (hit) {
    // Most recently used goes last, so the oldest is first to go.
    parsed.delete(key)
    parsed.set(key, hit)
    return hit
  }
  const { source, toSource } = mapMath(text)
  const placed = (places === '' ? [] : places.split(' ')).map((place) => {
    const [from, to] = place.split('-').map(Number)
    return { from: toSource(from), to: toSource(to) }
  })
  // react-markdown's sync Markdown is a plain function (no hooks), so its element tree can be kept and reused.
  const element = ReactMarkdown({
    children: source,
    remarkPlugins,
    rehypePlugins: placed.length
      ? [...rehypePlugins, [rehypeMarks, { marks: placed, source, everywhere }]]
      : rehypePlugins,
    components: placed.length ? markComponents : components
  })
  parsed.set(key, element)
  if (parsed.size > parsedLimit) parsed.delete(parsed.keys().next().value as string)
  return element
}

const isMarked = (node: ReactNode): boolean => {
  if (Array.isArray(node)) return node.some(isMarked)
  if (!isValidElement<{ children?: ReactNode }>(node)) return false
  return node.type === MarkNode || isMarked(node.props.children)
}

/**
 * Whether Markdown with `marksEverywhere` draws any of the marks; none when they lie in code. Throws for a text nested
 * too deep to parse, as Markdown would. The parsed text is kept, so drawing it afterwards costs no second parse.
 */
// Beside the cache it shares; a pure function does not break Fast Refresh in practice.
// eslint-disable-next-line react-refresh/only-export-components
export function drawsMarks(text: string, marks: readonly TextMark[]): boolean {
  return isMarked(parsedAnswer(text, placesOf(marks), true))
}

const noMarks: readonly TextMark[] = []

/** How many paragraphs, headings, lists and so on a block of a long file has. */
const blockParts = 50
/** Whose space below is never larger than that above what follows, nor comes from something inside, as a list's can. */
const cutAfter = new Set<unknown>([components.p, components.h1, components.h2, components.h3, components.h4])

/**
 * A parsed file in blocks (textBlocks), so that those out of view can be skipped. A block holds its margins (flow-root), as
 * a skipped one does, or its height would change then. So they don't collapse over its edge: it gives up its last one, and
 * the first of the next makes the space between them.
 */
function inBlocks(answer: ReactElement): ReactNode {
  const { children } = answer.props as { children?: ReactNode }
  if (!Array.isArray(children) || children.length <= blockParts) return answer
  const blocks: ReactNode[][] = [[]]
  let parts = 0
  let cut = false
  for (const child of children as ReactNode[]) {
    if (isValidElement(child)) {
      if (parts >= blockParts && cut) {
        blocks.push([])
        parts = 0
      }
      parts++
      cut = cutAfter.has(child.type)
    }
    blocks[blocks.length - 1].push(child)
  }
  return blockGroups(
    blocks.map((block, at) => (
      <div key={at} className={cn(blockClass, 'flow-root', at < blocks.length - 1 && '[&>:last-child]:mb-0')}>
        {/* A paragraph that comes first has no space above it; here it isn't the text's first. */}
        {at > 0 && <span hidden />}
        {block}
      </div>
    )),
    'div'
  )
}

/** One live chunk: finished chunks keep their props, so memo skips them. */
const Chunk = memo(function Chunk({
  text,
  highlight,
  fresh
}: {
  text: string
  highlight: boolean
  /** Offsets in this chunk. */
  fresh?: readonly FreshText[]
}): React.JSX.Element {
  const source = normalizeMath(text)
  const plugins = highlight ? rehypePlugins : mathOnly
  const added = source.length - text.length
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={
        fresh ? [...plugins, [rehypeFresh, { fresh, source, added, openFence: !highlight }]] : plugins
      }
      components={fresh ? freshComponents : components}
    >
      {source}
    </ReactMarkdown>
  )
})

/** The fresh pieces that reach into the chunk that starts at `start`, in its own offsets; undefined when none does. */
function freshFrom(fresh: readonly FreshText[] | undefined, start: number): FreshText[] | undefined {
  const inside = fresh?.filter((piece) => piece.to > start)
  return inside?.length
    ? inside.map(({ from, to, age }) => ({ from: from - start, to: to - start, age }))
    : undefined
}

/**
 * Renders an answer's markdown. Untrusted model text in, safe React elements out; typography is the caller's.
 * `live` is for a growing answer: it is cut at safe breaks so only the last chunk re-parses, and a code fence
 * is highlighted once it closes.
 */
// Memoized: a finished answer re-parses only when its text changes, not when the chat around it re-renders.
export const Markdown = memo(function Markdown({
  text,
  live = false,
  fresh,
  links,
  marks = noMarks,
  Mark,
  MarkEnd,
  marksEverywhere = false,
  blocks = false
}: {
  text: string
  live?: boolean
  /** What just came out of `text`, to fade in; read only with `live`. */
  fresh?: readonly FreshText[]
  /** Set for an answer that searched: only these addresses stay links, so a made-up one can't be clicked. */
  links?: readonly string[]
  /** Stretches of `text` that `Mark` draws, in order and without overlaps; read only without `live`. */
  marks?: readonly TextMark[]
  Mark?: MarkComponent
  /** Drawn after a mark's last piece, outside of the bold text, link or code it ends in; read only without `live`. */
  MarkEnd?: ComponentType<MarkEndData>
  /** Also in headings and tables, for a file; read only without `live`. */
  marksEverywhere?: boolean
  /** For a file in the side panel: what is out of view is skipped (inBlocks); read only without `live`. */
  blocks?: boolean
}): React.JSX.Element {
  const key = links?.join(' ')
  // Keyed on the joined addresses, not the array, which callers build anew on each render; a URL has no spaces.
  const allowed = useMemo(() => (key === undefined ? null : new Set(key.split(' ').map(pageKey))), [key])
  const places = placesOf(marks)
  // Kept here too: a chat with more answers than the cache holds would parse them all again on every event.
  const answer = useMemo(() => {
    if (live) return null
    const whole = parsedAnswer(text, places, marksEverywhere)
    return blocks ? inBlocks(whole) : whole
  }, [live, text, places, marksEverywhere, blocks])
  if (!live) {
    return (
      <AllowedLinks.Provider value={allowed}>
        <MarkContext.Provider value={Mark}>
          <MarkEndContext.Provider value={MarkEnd}>
            <div className="break-words select-text">{answer}</div>
          </MarkEndContext.Provider>
        </MarkContext.Provider>
      </AllowedLinks.Provider>
    )
  }
  const chunks = splitLive(text)
  const last = chunks.length - 1
  return (
    <div className="break-words select-text">
      <AllowedLinks.Provider value={allowed}>
        <CollapsibleBlocks.Provider value={false}>
          {chunks.map((chunk, i) => (
            <Chunk
              key={i}
              text={chunk}
              highlight={!(i === last && endsInOpenFence(chunk))}
              // Only the last chunk: the finished ones keep their props, so memo skips them.
              fresh={i === last ? freshFrom(fresh, text.length - chunk.length) : undefined}
            />
          ))}
        </CollapsibleBlocks.Provider>
      </AllowedLinks.Provider>
    </div>
  )
})
