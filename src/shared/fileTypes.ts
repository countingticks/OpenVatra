// What Windows' Open dialog offers, and what may start another program.

/**
 * The file types core reads as text, PDF and the zip documents included, images left out: lower case, no dot. A copy of core's list;
 * a test compares it with core/internal/attachments/testdata/types.json.
 */
export const attachableExtensions: readonly string[] = [
  'bash',
  'bat',
  'c',
  'cc',
  'cfg',
  'cjs',
  'cmd',
  'conf',
  'cpp',
  'cs',
  'css',
  'csv',
  'dart',
  'docx',
  'epub',
  'gitignore',
  'go',
  'h',
  'hpp',
  'htm',
  'html',
  'ini',
  'java',
  'js',
  'json',
  'jsonl',
  'jsx',
  'kt',
  'kts',
  'less',
  'log',
  'lua',
  'markdown',
  'md',
  'mjs',
  'pdf',
  'php',
  'pptx',
  'ps1',
  'psm1',
  'py',
  'r',
  'rb',
  'rs',
  'rst',
  'scala',
  'scss',
  'sh',
  'sql',
  'srt',
  'svelte',
  'swift',
  'tex',
  'toml',
  'ts',
  'tsv',
  'tsx',
  'txt',
  'vtt',
  'vue',
  'xlsx',
  'xml',
  'yaml',
  'yml',
  'zsh'
]

/** The only types handed to Windows to open: an attachment can also be a script, which Windows would run. */
export const ownAppExtensions = [
  'pdf',
  'docx',
  'xlsx',
  'pptx',
  'epub',
  'txt',
  'md',
  'csv',
  'tsv',
  'log'
] as const

/** Takes a file name or a full path; only what follows the last dot counts. */
export function opensInOwnApp(name: string): boolean {
  const dot = name.lastIndexOf('.')
  if (dot === -1) return false
  const extension = name.slice(dot + 1).toLowerCase()
  return ownAppExtensions.some((allowed) => allowed === extension)
}
