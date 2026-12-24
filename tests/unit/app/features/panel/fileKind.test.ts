import { describe, expect, it } from 'vitest'
import { codeLanguage, fileKind, type FileKind } from '@app/features/panel/fileKind'
import { attachableExtensions } from '@shared/fileTypes'

describe('how a file is shown', () => {
  it.each<[string, FileKind, string | null]>([
    ['README.md', 'markdown', null],
    ['notes.MARKDOWN', 'markdown', null],
    ['prices.csv', 'table', null],
    ['prices.tsv', 'table', null],
    ['report.pdf', 'pdf', null],
    ['notes.txt', 'text', null],
    ['notes.rst', 'text', null],
    ['main.log', 'text', null],
    ['film.srt', 'text', null],
    ['film.vtt', 'text', null],
    ['letter.docx', 'text', null],
    ['book.xlsx', 'text', null],
    ['slides.pptx', 'text', null],
    ['novel.epub', 'text', null],
    ['LICENSE', 'text', null],
    ['readme', 'text', null],
    ['Dockerfile', 'code', null],
    ['Makefile', 'code', 'makefile'],
    ['index.html', 'code', 'xml'],
    ['index.htm', 'code', 'xml'],
    ['feed.xml', 'code', 'xml'],
    ['.gitignore', 'code', null],
    ['app.test.ts', 'code', 'typescript'],
    ['main.py', 'code', 'python'],
    ['run.ps1', 'code', null],
    ['constructor', 'code', null]
  ])('%s: %s, %s', (name, kind, language) => {
    expect(fileKind(name)).toBe(kind)
    expect(codeLanguage(name)).toBe(language)
  })

  it('every type that can be attached has a kind, and what is not code is listed here', () => {
    const others = attachableExtensions.filter((extension) => fileKind(`a.${extension}`) !== 'code')

    expect(others).toEqual([
      'csv',
      'docx',
      'epub',
      'log',
      'markdown',
      'md',
      'pdf',
      'pptx',
      'rst',
      'srt',
      'tsv',
      'txt',
      'vtt',
      'xlsx'
    ])
  })
})
