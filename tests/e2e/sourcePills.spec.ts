import { execFile } from 'child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

// No sentence uses the word "tower": it is the file's name, so only a pill would bring it into a selection.
const first = [
  'The lighthouse keeper recorded every passing vessel in a leather notebook, and the harbour master read the notebook aloud on winter evenings.',
  'Bananas ripen much faster beside apples because the ethylene gas that apples release speeds up the softening of nearby fruit.',
  'Glaciers carve wide valleys with flat floors while rivers tend to cut narrow channels whose steep walls meet in a sharp point.',
  'A violin maker seasons spruce boards for several years before carving the front plate, so that the wood no longer shrinks or twists.',
  'Honeybees tell their sisters where to find flowers by dancing on the comb, with the angle of the dance showing the direction.',
  'Medieval scribes prepared parchment from animal skins that they soaked in lime, scraped with curved knives and stretched on frames.',
  'Sourdough bread rises slowly because wild yeast and lactic bacteria share the flour and produce gas over many patient hours.',
  'The municipal library lends seeds in paper envelopes each spring and asks gardeners to return a handful after the autumn harvest.',
  'Penguins huddle in large circles against polar wind and keep shuffling so that every bird gets a turn in the warm middle.',
  'Old clockmakers regulated a pendulum by turning a small brass nut under the bob, lengthening or shortening its swing a little.',
  'Coral polyps build limestone skeletons around themselves and over thousands of years these pile up into enormous offshore reefs.',
  'The night train to the coast carries bicycles in a separate wagon where conductors strap each frame to a padded wooden rail.',
  'Potters wedge clay on a plaster table to drive out trapped air, since bubbles can burst and crack a vessel inside the kiln.',
  'Arctic terns fly from one end of the planet to the other and back again every year, seeing more daylight than any other animal.',
  'A cheese cave stays cool and damp so that friendly moulds can form a rind while the maker turns every wheel twice a week.',
  'Surveyors once measured farmland with an iron chain of one hundred links that two assistants dragged carefully across the fields.',
  'Octopuses change the colour and texture of their skin within a second, matching gravel, weed or sand to hide from hunters.',
  'The village bakery fires its brick oven with vine cuttings, which burn hot and fast and leave a faint sweetness on the crust.',
  'Weavers thread the loom with a long warp before the first pass of the shuttle, checking the tension of each string by hand.',
  'Rain that falls on the limestone plateau disappears into cracks and comes out again as a cold spring far down the gorge.'
]
const second = [
  'Sailmakers cut each panel of canvas with a gentle curve so that the finished sail takes a full round shape when the wind fills it.',
  'Mushrooms are only the fruit of a much larger organism whose fine threads spread through soil and rotting logs for many metres.',
  'The observatory opens its dome on clear Fridays and lets visitors look at the rings of Saturn through a restored refracting lens.',
  'Blacksmiths judge the heat of steel by its glow, working it while it shines orange and putting it aside once it turns dull red.',
  'Salt farmers flood shallow pans with seawater and rake the white crystals into heaps after the sun has taken the moisture away.',
  'A children’s choir rehearses in the old customs house, where the vaulted ceiling carries even the quietest voice to the door.',
  'Beavers fell young willows near the water and weave the branches with mud into dams that raise the level of a whole stream.',
  'The tram depot repaints two carriages each summer in their original green and cream, copying samples found under the floorboards.',
  'Paper makers beat cotton rags into a pulp, lift it from the vat on a wire screen and press the wet sheets between felt blankets.',
  'Migrating cranes rest on the flooded meadows for a fortnight and birdwatchers count them from a wooden hide at first light.',
  'Orchard growers thin the young pears in June so that the remaining fruit grows larger and the heavy branches do not break.',
  'The harbour ferry runs on batteries that charge from a shore cable during the ten minutes it takes passengers to step aboard.',
  'Stonemasons number every block before taking down a crumbling arch, then set each one back exactly where it stood before.',
  'Tea pickers take only two leaves and a bud from each shoot and carry the baskets to the drying shed before the midday heat.',
  'A lock keeper raises the paddles slowly to fill the chamber, because a sudden rush of water could throw a narrow boat about.',
  'Fireflies flash in patterns particular to their kind, and a female answers only the rhythm of a male from her own species.',
  'Glassblowers gather a glowing lump on a hollow pipe and keep it turning so that it does not sag while they shape the rim.',
  'The weather station on the ridge sends its readings every ten minutes by radio to a small computer in the forester’s kitchen.',
  'Cobblers soak thick leather soles overnight and hammer them on an iron last to close the fibres before stitching them on.',
  'Volunteers clear the mill race of reeds each April so that the old wooden wheel can turn again for the open weekend.'
]
const filler = Array.from({ length: 300 }, (_, i) => `Page ${i + 1} of the album is empty.`)
const file = [...first, ...filler, ...second].join('\n\n')

const long = 'restore --from northern-archive --keep every original label and date stamp'
/** Five paragraphs of eight sentences, taken in turn from the two groups, so neighbours never share a passage. */
const sentences = first.flatMap((sentence, i) => [sentence, second[i]])
const reply = Array.from({ length: 5 }, (_, p) => sentences.slice(p * 8, p * 8 + 8))
  .map((paragraph, p) => {
    // One ends in bold, one in inline code long enough to wrap.
    if (p === 1) paragraph[3] = paragraph[3].replace(/(\S+ \S+ \S+\.)$/, '**$1**')
    if (p === 2) paragraph[7] = `${paragraph[7].slice(0, -1)} \`${long}\``
    return paragraph.join(' ')
  })
  .join('\n\n')

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

test.beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-pills-'))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))
  const replyFile = join(workDir, 'reply.md')
  await writeFile(replyFile, `${reply}\n`)

  userDataDir = await createUserDataDir()
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: { ...process.env, FAKE_SERVER_REPLY_FILE: replyFile, FAKE_SERVER_TOKEN_DELAY: '5ms' }
  })
  mainWindow = await app.firstWindow()
  await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
  await expect
    .poll(() => mainWindow.evaluate(async () => (await window.api.core.getState()).status), {
      timeout: 20_000
    })
    .toBe('ready')
  // Small, so the answer is several views long.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(900, 600))
})

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

/** Where a character of the last answer stands: its paragraph and its place in that paragraph's text. */
interface Line {
  paragraph: number
  offset: number
  top: number
}

/**
 * The first character in view of the last answer, or, with `of`, that character again. Its `top` is from the view's top.
 */
function lineInView(of?: Line): Promise<Line | null> {
  return mainWindow.evaluate((wanted) => {
    const view = document.querySelector('[role="log"]')!
    const viewTop = view.getBoundingClientRect().top
    const entry = Array.from(view.querySelectorAll('[data-entry]')).at(-1)!
    const paragraphs = Array.from(entry.querySelectorAll('p'))
    for (let paragraph = wanted?.paragraph ?? 0; paragraph < paragraphs.length; paragraph++) {
      const walker = document.createTreeWalker(paragraphs[paragraph], NodeFilter.SHOW_TEXT)
      let before = 0
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        for (let i = 0; i < node.length; i++) {
          if (!/\S/.test(node.data[i]) || (wanted && before + i !== wanted.offset)) continue
          const range = document.createRange()
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          const top = range.getBoundingClientRect().top - viewTop
          if (wanted || top >= 0) return { paragraph, offset: before + i, top }
        }
        before += node.length
      }
    }
    return null
  }, of)
}

test('the line being read stays when the pills come, and each pill ends its sentence', async () => {
  test.slow()
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  const pills = conversation.locator('[data-pills]')

  await mainWindow
    .locator('input[type="file"]')
    .setInputFiles({ name: 'tower.txt', mimeType: 'text/plain', buffer: Buffer.from(file) })
  await expect(mainWindow.getByRole('status', { name: 'Uploading tower.txt' })).toHaveCount(0, {
    timeout: 20_000
  })
  await message.fill('What do you know about crafts?')
  await message.press('Enter')

  // While the fourth paragraph is written, up to the middle of the second.
  await expect(conversation.getByText(sentences[30].slice(0, 30))).toBeVisible({ timeout: 30_000 })
  await conversation.evaluate((view) => {
    const paragraphs = Array.from(view.querySelectorAll('[data-entry]')).at(-1)!.querySelectorAll('p')
    const box = paragraphs[1].getBoundingClientRect()
    view.scrollTop += box.top + box.height / 2 - view.getBoundingClientRect().top
  })
  await expect(pills).toHaveCount(0)
  // Far enough from the end that the chat no longer follows it.
  expect(await conversation.evaluate((v) => v.scrollHeight - v.scrollTop - v.clientHeight)).toBeGreaterThan(
    100
  )
  const read = (await lineInView())!
  expect(read.paragraph).toBe(1)

  await expect(pills).toHaveCount(40, { timeout: 60_000 })
  const now = (await lineInView(read))!
  expect(Math.abs(now.top - read.top)).toBeLessThanOrEqual(1)
  const views = await conversation.evaluate((view) => view.scrollHeight / view.clientHeight)
  expect(views).toBeGreaterThanOrEqual(4)

  // How far each pill's middle is from the middle of its sentence's last character.
  const apart = await conversation.evaluate((view) =>
    Array.from(view.querySelectorAll<HTMLElement>('[data-pills]'), (pill) => {
      // Laid out, though out of view.
      pill.closest<HTMLElement>('[data-entry]')!.style.contentVisibility = 'visible'
      const piece = Array.from(view.querySelectorAll(`[data-linked="${pill.dataset.pills}"]`)).at(-1)!
      const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT)
      let last: Text | null = null
      while (walker.nextNode()) {
        if ((walker.currentNode as Text).data.trim() !== '') last = walker.currentNode as Text
      }
      const range = document.createRange()
      range.setStart(last!, last!.data.trimEnd().length - 1)
      range.setEnd(last!, last!.data.trimEnd().length)
      const character = range.getBoundingClientRect()
      const button = pill.querySelector('button')!.getBoundingClientRect()
      return Math.abs(button.top + button.height / 2 - (character.top + character.height / 2))
    })
  )
  expect(apart).toHaveLength(40)
  // A wrapped line would be about 25px off.
  expect(Math.max(...apart)).toBeLessThan(10)

  const selected = await conversation.evaluate((view) => {
    const range = document.createRange()
    range.selectNodeContents(Array.from(view.querySelectorAll('[data-quote]')).at(-1)!)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    const text = getSelection()!.toString()
    getSelection()!.removeAllRanges()
    return text
  })
  expect(selected).toContain(first[0])
  expect(selected).toContain(long)
  expect(selected).not.toContain('tower')
})

test('a chat left at its end is still at its end when the pills have come', async () => {
  test.slow()
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const message = mainWindow.getByRole('textbox', { name: 'Message' })

  await message.fill('And about animals?')
  await message.press('Enter')

  await expect(conversation.locator('[data-pills]')).toHaveCount(80, { timeout: 60_000 })
  await expect
    .poll(() => conversation.evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight))
    .toBeLessThanOrEqual(1)
})
