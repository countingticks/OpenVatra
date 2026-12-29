// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../../..')

const zoomsOrSlides = /\b(?:slide|zoom)-(?:in|out)-/
const fades = /\banimate-(?:in|out)\b/
const sizeOrPlace = String.raw`\b(?:width|height|left|right|top|bottom|inset|padding|margin|flex)\b`
/** Tailwind's `transition-[…]`, and the CSS property up to its semicolon. */
const easesSizeOrPlace = new RegExp(
  String.raw`\btransition-\[[^\]]*${sizeOrPlace}|\btransition(?:-property)?:[^;]*${sizeOrPlace}`
)

/** The files that may zoom or slide, each with its reason. */
const mayZoomOrSlide = [
  // The sent message rises (new content in the chat).
  'src/app/features/runs/Transcript.tsx'
]

/** The files that may fade, each with its row of "Motion" in AGENTS.md. */
const mayFade = [
  'src/app/ui/dialog.tsx', // 9
  'src/app/ui/tooltip.tsx', // 9
  'src/app/ui/preview-card.tsx', // 9
  'src/app/ui/SettingRow.tsx', // 9
  'src/app/ui/MessageRegion.tsx', // 9
  'src/app/features/models/DownloadingGroup.tsx', // 9
  'src/app/features/chat/ChatScreen.tsx', // 9
  'src/app/features/runs/Transcript.tsx' // 3
]

/** The files that may ease a size or a place, each with its row of "Motion" in AGENTS.md. */
const mayEaseSizeOrPlace = [
  'src/app/ui/Fold.tsx', // 4
  'src/app/ui/OverlayScroll.tsx', // 6
  'src/app/ui/slider.tsx', // 6
  'src/app/features/models/DownloadBar.tsx', // 7
  'src/app/features/models/MemoryLine.tsx', // 7
  'src/app/features/settings/DataSettings.tsx' // 7
]

function matching(pattern: RegExp): string[] {
  return readdirSync(path.join(root, 'src/app'), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(?:tsx?|css)$/.test(file))
    .map((file) => `src/app/${file.replaceAll('\\', '/')}`)
    .filter((file) => pattern.test(readFileSync(path.join(root, file), 'utf8')))
    .sort()
}

const help = 'See "Motion" in AGENTS.md for what may move.'

describe('motion', () => {
  it('nothing in src/app zooms or slides in, but the files on the list', () => {
    expect(matching(zoomsOrSlides), help).toEqual([...mayZoomOrSlide].sort())
  })

  it('nothing in src/app fades in or out, but the files on the list', () => {
    expect(matching(fades), help).toEqual([...mayFade].sort())
  })

  it('nothing in src/app eases a size or a place, but the files on the list', () => {
    expect(matching(easesSizeOrPlace), help).toEqual([...mayEaseSizeOrPlace].sort())
  })

  it.each([
    ['transition-[padding]', true],
    ['transition-[left,border-color]', true],
    ['transition: width 200ms', true],
    ['transition-[background-color]', false],
    ['transition-colors', false],
    ['transition-duration: 0s', false]
  ])('the pattern for a size or a place: %s is found: %s', (text, found) => {
    expect(easesSizeOrPlace.test(text)).toBe(found)
  })

  it.each([
    ['data-open:zoom-in-95', true],
    ['data-[side=top]:slide-in-from-bottom-2', true],
    ['zoom-out-95', true],
    ['ZoomRow', false],
    ['data-slide', false],
    ['fade-in-0', false],
    ['sidebar-in', false]
  ])('the pattern for zoom and slide: %s is found: %s', (text, found) => {
    expect(zoomsOrSlides.test(text)).toBe(found)
  })
})
