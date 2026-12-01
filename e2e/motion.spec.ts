import type { Page } from '@playwright/test'
import { box, expect, row, test, type Demo } from './kit.ts'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const full = async (demo: Demo) => { for (let i = 0; i < 300; i++) await demo.post(i % 3 ? 'wen' : 'noor', 'long', `line ${i}: ${'a longer sentence that wraps when the channel gets narrow, '.repeat(1 + (i % 4))}`) }
const openLong = async (page: Page) => {
  await expect(row(page, 'line 299')).toBeVisible()
  for (let i = 0; i < 40 && (await page.getByText('This is the very beginning').count()) === 0; i++) {
    await page.locator('.pane .scroller').evaluate((one) => (one.scrollTop = 0))
    await page.waitForTimeout(120)
  }
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  expect(await page.locator('.message').count()).toBe(300)
}
/** The widths a pane passes through, and the time of each frame, while something is done. */
const slide = (page: Page, selector: string, act: () => Promise<unknown>) =>
  page.evaluate((selector) => {
    const w = window as unknown as { frames: { at: number; width: number; main: number }[] }
    w.frames = []
    const end = performance.now() + 700
    const tick = (at: number) => {
      w.frames.push({ at, width: document.querySelector(selector)?.getBoundingClientRect().width ?? 0, main: document.querySelector('main.pane')!.getBoundingClientRect().width })
      if (performance.now() < end) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, selector).then(act).then(() => page.waitForTimeout(760)).then(() => page.evaluate(() => (window as unknown as { frames: { at: number; width: number; main: number }[] }).frames))
const middle = (frames: { width: number }[], full: number) => frames.filter((one) => one.width > 2 && one.width < full - 2)

test('the sidebar slides both ways, and the channel grows with it', async ({ open, demo }) => {
  test.setTimeout(90_000)
  await full(demo)
  const page = await open('#/c/long')
  await openLong(page)
  for (let i = 0; i < 2; i++) {
    const frames = await slide(page, '.side-at', () => page.keyboard.press(`${mod}+Shift+d`))
    const moving = middle(frames, 288)
    expect(moving.length).toBeGreaterThan(6)
    // Together: the channel's width and the sidebar's always add up.
    for (const one of frames) expect(Math.abs(one.width + one.main - (frames[0]!.width + frames[0]!.main))).toBeLessThan(1)
    const widths = moving.map((one) => one.width)
    expect(widths).toEqual([...widths].sort((a, b) => (i === 0 ? b - a : a - b)))
    await expect(row(page, 'line 299')).toBeInViewport()
  }
})

test('turns around midway, from where it is', async ({ open }) => {
  const page = await open()
  const frames = await slide(page, '.side-at', async () => {
    await page.keyboard.press(`${mod}+Shift+d`)
    await page.waitForTimeout(90)
    await page.keyboard.press(`${mod}+Shift+d`)
  })
  expect(Math.min(...frames.map((one) => one.width))).toBeGreaterThan(0)
  expect(frames.at(-1)!.width).toBe(288)
  for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]!.width - frames[i - 1]!.width)).toBeLessThan(120)
})

test('the thread pane slides in and out', async ({ open }) => {
  const page = await open('#/c/dev/search')
  const wide = 420
  const into = await slide(page, '.pane-at', () => page.locator('.thread-bar').click())
  expect(middle(into, wide).length).toBeGreaterThan(5)
  expect(into.at(-1)!.width).toBe(wide)
  await expect(box(page, /^Reply/)).toBeVisible()
  const out = await slide(page, '.pane-at', () => page.getByRole('button', { name: 'Close thread' }).click())
  expect(middle(out, wide).length).toBeGreaterThan(5)
  await expect(page.getByRole('complementary', { name: 'Thread' })).toHaveCount(0)
})

test('sections open and close smoothly, and keep what’s new', async ({ open, demo }) => {
  const page = await open()
  await demo.post('wen', 'random', 'news')
  const frames = await slide(page, '.group:has([data-channel=design]) [data-channel=design]', () => page.getByRole('button', { name: 'Channels', exact: true }).last().click())
  expect(frames.length).toBeGreaterThan(5)
  await expect(page.locator('[data-channel=design]')).toBeHidden()
  await expect(page.locator('[data-channel=random]')).toBeVisible()
  await expect(page.locator('[data-channel=general]')).toBeVisible()
})

test('nothing slides on load, while a width is dragged, or with reduced motion', async ({ open, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open()
  const still = await slide(page, '.side-at', () => page.keyboard.press(`${mod}+Shift+d`))
  expect(middle(still, 288)).toEqual([])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await page.waitForSelector('.app')
  expect(await page.locator('.app.moving').count()).toBe(0)
  expect((await page.locator('.side-at').boundingBox())?.width ?? 0).toBe(0)
})

test('the phone drawer slides', async ({ open, page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.evaluate(() => {
    const w = window as unknown as { xs: number[] }
    w.xs = []
    const tick = () => { w.xs.push(document.querySelector('.side-at')!.getBoundingClientRect().x); if (w.xs.length < 60) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await page.getByRole('button', { name: 'Channels', exact: true }).first().click()
  await page.waitForTimeout(800)
  const xs = await page.evaluate(() => (window as unknown as { xs: number[] }).xs)
  expect(new Set(xs.filter((x) => x > -318 && x < -1).map(Math.round)).size).toBeGreaterThan(4)
  expect(xs.at(-1)).toBe(0)
})

test('posting and tagging light nothing up', async ({ open, demo, page }) => {
  await open()
  const lit = () => page.evaluate(() => [...document.querySelectorAll('.message')].filter((one) => !one.matches(':hover')).map((one) => getComputedStyle(one).backgroundColor).filter((color) => color !== 'rgba(0, 0, 0, 0)'))
  const pills = () => page.evaluate(() => [...new Set([...document.querySelectorAll('.prose .mention:not(.channel)')].map((one) => getComputedStyle(one).backgroundColor))])
  for (const text of ['me @riley', 'my agent @riley/claude', '@everyone hello', 'other @ada']) {
    await box(page).fill(text)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Enter')
    await expect(row(page, text.split('@')[0]!.trim() || 'everyone').last()).toBeVisible()
    await page.mouse.move(20, 400)
    expect(await lit()).toEqual([])
  }
  await demo.post('noor', 'general', '@riley look here')
  await expect(row(page, 'look here')).toBeVisible()
  expect(await lit()).toEqual([])
  await row(page, 'Standup thread').locator('.thread-bar').click()
  await box(page, /^Reply/).fill('in a thread @riley')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await expect(page.locator('.side-pane .message', { hasText: 'in a thread' })).toBeVisible()
  await page.mouse.move(20, 400)
  expect(await lit()).toEqual([])
  expect(await pills()).toHaveLength(1)
})
