// Claude Code hook: after the agent edits or writes a file, format it with Prettier (Go files with gofmt) so no
// separate format step is needed. Gets the tool call as JSON on stdin; files outside this project and file types Prettier doesn't
// know are skipped. It never blocks the edit: a formatting failure only prints a note.
import { spawnSync } from 'node:child_process'
import { relative, isAbsolute } from 'node:path'

let input = ''
for await (const chunk of process.stdin) input += chunk

const filePath = JSON.parse(input).tool_input?.file_path
const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
const inside =
  filePath && !relative(projectDir, filePath).startsWith('..') && !isAbsolute(relative(projectDir, filePath))

if (inside) {
  const [name, command, args] = filePath.endsWith('.go')
    ? ['gofmt', 'gofmt', ['-w', filePath]]
    : [
        'prettier',
        process.execPath,
        [
          'node_modules/prettier/bin/prettier.cjs',
          '--write',
          '--ignore-unknown',
          '--log-level',
          'warn',
          filePath
        ]
      ]
  const result = spawnSync(command, args, { cwd: projectDir, encoding: 'utf8' })
  // `error` is set when the program couldn't start, for example gofmt missing from PATH.
  if (result.status !== 0)
    console.error(
      `${name}: ${(result.error?.message ?? (result.stderr || result.stdout)).trim().split('\n')[0]}`
    )
}
