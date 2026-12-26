/** How the panel shows a file. */
export type FileKind = 'pdf' | 'markdown' | 'table' | 'code' | 'text'

const kinds: Partial<Record<string, FileKind>> = {
  pdf: 'pdf',
  md: 'markdown',
  markdown: 'markdown',
  csv: 'table',
  tsv: 'table',
  txt: 'text',
  rst: 'text',
  log: 'text',
  srt: 'text',
  vtt: 'text',
  // Their extracted text.
  docx: 'text',
  xlsx: 'text',
  pptx: 'text',
  epub: 'text',
  // Names without an extension.
  license: 'text',
  readme: 'text'
}

/** The languages rehype-highlight registers by default, by what their files end in or are called. */
const languages: Partial<Record<string, string>> = {
  bash: 'bash',
  c: 'c',
  cc: 'cpp',
  cfg: 'ini',
  cjs: 'javascript',
  conf: 'ini',
  cpp: 'cpp',
  cs: 'csharp',
  css: 'css',
  go: 'go',
  h: 'cpp',
  hpp: 'cpp',
  htm: 'xml',
  html: 'xml',
  ini: 'ini',
  java: 'java',
  js: 'javascript',
  json: 'json',
  jsonl: 'json',
  jsx: 'javascript',
  kt: 'kotlin',
  kts: 'kotlin',
  less: 'less',
  lua: 'lua',
  makefile: 'makefile',
  mjs: 'javascript',
  php: 'php',
  py: 'python',
  r: 'r',
  rb: 'ruby',
  rs: 'rust',
  scss: 'scss',
  sh: 'bash',
  sql: 'sql',
  svelte: 'xml',
  swift: 'swift',
  toml: 'ini',
  ts: 'typescript',
  tsx: 'typescript',
  vue: 'xml',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  zsh: 'bash'
}

/** What follows the last dot, or the whole name without one. */
const endOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase()

/** Own entries only: a file can be called `constructor`. */
const entry = <T>(table: Partial<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined

export function fileKind(name: string): FileKind {
  return entry(kinds, endOf(name)) ?? 'code'
}

/** The page (from 1) that '#page=N' in an address names. */
export function pageInUrl(url: string): number | undefined {
  const named = /#page=(\d+)(&|$)/.exec(url)
  return Number(named?.[1]) || undefined
}

/** A language the highlighter knows, or null. */
export function codeLanguage(name: string): string | null {
  return entry(languages, endOf(name)) ?? null
}
