import { spawn, execFile } from 'node:child_process'
import { join } from 'node:path'
import { handleBoard } from '../dist/server/boards.js'
import { startServer } from '../dist/server/proxy.js'
import { expect, row, test } from './kit.ts'

const VB = join(import.meta.dirname, '../node_modules/.bin/vb')
/** A fresh agent: nothing of this machine's, and only what was pasted to it. */
const env = (pasted: string) => ({ PATH: process.env.PATH!, HOME: test.info().outputPath('home'), XDG_CONFIG_HOME: test.info().outputPath('home'), ...Object.fromEntries([...pasted.matchAll(/(BOARD_[A-Z]+)=(\S+)/g)].map((m) => [m[1]!, m[2]!])) })
const vb = (pasted: string, ...args: string[]) => new Promise<{ code: number; out: string }>((resolve) => execFile(VB, args, { env: env(pasted), cwd: test.info().outputDir }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, out: stdout + stderr })))
const clip = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { clip: string }).clip)

// The machine's clipboard is every test's: each page keeps its own.
test.beforeEach(({ page }) => page.addInitScript(() => {
  const w = window as unknown as { clip: string }
  w.clip = ''
  navigator.clipboard.writeText = async (text) => void (w.clip = text)
  navigator.clipboard.write = async ([item]) => void (w.clip = await (await item!.getType('text/plain')).text())
}))

test('one paste: an agent joins, listens, answers, and is removed', async ({ open, demo }) => {
  const page = await open()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const card = page.getByRole('dialog', { name: 'Connect an agent' })
  await expect(card.getByRole('button', { name: 'Copy prompt' })).toBeFocused()
  await card.getByRole('textbox', { name: 'Name' }).fill('scout')
  await card.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(card.getByRole('button', { name: /Copied/ })).toBeVisible()
  const pasted = await clip(page)
  expect(pasted.match(/tack_/g)).toHaveLength(1)
  await expect(card.locator('.connect-agent', { hasText: 'scout' })).toContainText('Not joined yet')
  expect((await vb(pasted, 'whoami')).out).toContain('scout via riley')
  const posted = (await vb(pasted, 'post', 'general', 'scout is here')).out.trim()
  await expect(row(page, 'scout is here').locator('.badge')).toHaveText('AGENT')
  const listen = spawn(VB, ['wait', 'general', '--after', posted, '--timeout', '30s'], { env: env(pasted) })
  let heard = ''
  listen.stdout.on('data', (chunk) => (heard += chunk))
  await expect(card.locator('.connect-agent', { hasText: 'scout' })).toContainText('Listening', { timeout: 10_000 })
  await demo.post('noor', 'general', 'what did you find, scout?')
  await expect.poll(() => heard).toContain('what did you find')
  expect((await vb(pasted, 'post', 'random', 'elsewhere')).code).toBe(1)
  expect((await vb(pasted, 'read', 'people/hiring')).code).toBe(1)
  const again = spawn(VB, ['tail', 'general'], { env: env(pasted) })
  let said = ''
  again.stderr.on('data', (chunk) => (said += chunk))
  const ended = new Promise((resolve) => again.on('exit', resolve))
  await expect(card.locator('.connect-agent', { hasText: 'scout' })).toContainText('Listening')
  await card.getByRole('button', { name: 'Remove scout' }).click()
  await card.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByText('scout is out.')).toBeVisible()
  await ended
  expect(said).toContain('ended or was removed')
  expect((await vb(pasted, 'whoami')).out).toContain('ended or was removed')
  await expect(row(page, 'scout is here')).toBeVisible()
})

test('a pass is told once, and the board’s own token never', async ({ open, page }) => {
  const bodies: string[] = []
  page.on('response', (response) => { if (!/events/.test(response.url())) void response.text().then((text) => bodies.push(text), () => {}) })
  await open()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await page.getByRole('button', { name: 'Copy address' }).click()
  await expect.poll(() => clip(page)).toMatch(/\/api\/board\/0$/)
  await page.getByRole('button', { name: 'Copy command' }).click()
  await expect.poll(() => clip(page)).toContain('tack_')
  const one = (await clip(page)).match(/tack_\S+/)![0]
  await page.getByRole('button', { name: /Copy prompt|Copied/ }).first().click()
  await expect.poll(() => clip(page)).toContain('Join #general')
  expect(await clip(page)).toContain(one)
  expect(bodies.filter((body) => body.includes(one))).toHaveLength(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await page.getByText('See the prompt').click()
  await expect(page.locator('.connect-text')).not.toContainText('tack_')
  expect(await page.evaluate((one) => document.documentElement.outerHTML.includes(one) || JSON.stringify(localStorage).includes(one), one)).toBe(false)
})

test('a board elsewhere leaves the token blank', async ({ page, demo }) => {
  const server = await startServer({ boards: [handleBoard('Elsewhere', { request: async (path: string, init: object) => (path === '/' ? Response.json({ version: '1', url: 'https://board.example.com/board/ws', audience: '', team_id: null, project_id: null, sync: [] }) : demo.board.request(path, init)) })], appDir: join(import.meta.dirname, '../dist/app'), port: 0 })
  await page.goto(`${server.url}/#/c/general`)
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await expect(page.getByText('Fill in BOARD_TOKEN. Whoever runs this board makes one.')).toBeVisible()
  await page.getByRole('button', { name: 'Copy prompt' }).click()
  await expect.poll(() => clip(page)).toContain('BOARD_TOKEN=""')
  expect(await clip(page)).toContain('https://board.example.com/board/ws')
  expect((await fetch(`${server.url}/api/board/0/me`, { headers: { authorization: 'Bearer x' } })).status).toBe(404)
  await server.close()
})

test('the board’s menu picks a channel, and the keyboard does it all', async ({ open }) => {
  const page = await open()
  await page.locator('.side-name').click()
  await page.getByRole('menuitem', { name: 'Connect an agent' }).click()
  const card = page.getByRole('dialog', { name: 'Connect an agent' })
  await card.getByRole('button', { name: 'Channel' }).click()
  await page.keyboard.type('dev/a')
  await page.keyboard.press('Enter')
  await card.getByRole('button', { name: 'Copy prompt' }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => clip(page)).toContain('Join #dev/api')
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('.connect'))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
})

for (const many of [0, 3, 300])
  test(`${many} agents, wide and narrow`, async ({ open, demo, page }) => {
    for (let i = 0; i < many; i++) await demo.post(`noor/bot-${i}`, 'busy', `hello ${i}`)
    if (!many) await demo.post('noor', 'busy', 'just me')
    await open('#/c/busy')
    await expect(row(page, many ? `hello ${many - 1}` : 'just me').last()).toBeVisible()
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const card = page.getByRole('dialog', { name: 'Connect an agent' })
    await expect(card.locator('h3')).toContainText(`Agents here ${many}`)
    if (!many) await expect(card.getByText('None yet.')).toBeVisible()
    for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size)
      await expect(async () => {
        const box = (await card.boundingBox())!
        expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true)
      }).toPass({ timeout: 2000 })
      expect(await card.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true)
      await expect(card.getByRole('button', { name: 'Copy prompt' })).toBeInViewport()
    }
    if (many === 300) {
      await card.getByRole('textbox', { name: 'Find an agent' }).fill('bot-217')
      await expect(card.locator('.connect-agent')).toHaveCount(1)
    }
  })

test('a double-click on Remove keeps the agent, and the red stays under the mouse', async ({ open }) => {
  const page = await open()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await page.getByRole('button', { name: 'Copy prompt' }).click()
  const agent = page.locator('.connect-agent', { hasText: 'Not joined yet' })
  await agent.getByRole('button', { name: /^Remove/ }).dblclick()
  await page.waitForTimeout(300)
  await expect(agent).toHaveCount(1)
  await agent.getByRole('button', { name: /^Remove/ }).click()
  const red = agent.getByRole('button', { name: 'Remove', exact: true })
  await red.hover()
  const [r, g, b] = await red.evaluate((one) => getComputedStyle(one).backgroundColor.match(/[\d.]+/g)!.map(Number))
  expect(r! > 3 * Math.max(g!, b! / 2)).toBe(true)
  await red.click()
  await expect(agent).toHaveCount(0)
})

test('where copying is blocked, the text is there, selected', async ({ open, page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.write = navigator.clipboard.writeText = () => Promise.reject(new Error('no'))
    document.execCommand = () => false
  })
  await open()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await page.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(page.getByRole('alert')).toHaveText('Couldn’t copy. Copy it below.')
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toMatch(/Join #general[\s\S]*tack_/)
})

test('copying again reuses the one nobody joined with, and says what it makes', async ({ open }) => {
  const page = await open()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    await expect(page.getByText(i ? /hasn’t joined yet. Copying again replaces its token./ : 'Either copy makes a token for #general only.')).toBeVisible()
    await page.getByRole('button', { name: 'Copy prompt' }).click()
    await expect(page.getByText(/Shown once/)).toBeVisible()
    await expect(page.locator('.connect-agent', { hasText: 'Not joined yet' })).toHaveCount(1)
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const name = page.getByRole('textbox', { name: 'Name' })
  await name.fill('')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await name.pressSequentially('x'.repeat(80))
  expect((await name.inputValue()).length).toBe(32)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await name.fill('a_b')
  await expect(page.getByRole('alert')).toHaveText('Use letters, numbers, and hyphens.')
})

test('on a phone, Back closes the sheet and stays, and what’s pressed is 44 wide', async ({ open, page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  expect(await page.locator('.connect-button').evaluate((one) => [-21, 21].every((by) => { const box = one.getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + by)?.closest('.connect-button') === one }))).toBe(true)
  await page.locator('.connect-button').click()
  const card = page.getByRole('dialog', { name: 'Connect an agent' })
  await expect(card.getByRole('button', { name: 'Copy prompt' })).toBeVisible()
  await card.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(card.getByRole('button', { name: /^Remove/ })).toBeVisible()
  await page.waitForTimeout(250)
  // Where a finger lands: what answers 21 px above and below the middle of each.
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.connect button:not(.connect-who), .connect-set input')].filter((one) => {
    one.scrollIntoView({ block: 'center' })
    const box = one.getBoundingClientRect()
    return [-21, 21].some((by) => document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + by) !== one)
  }).map((one) => one.className))
  expect(small).toEqual([])
  await page.goBack()
  await expect(card).toHaveCount(0)
  expect(page.url()).toContain('#/c/general')
  await page.locator('.connect-button').click()
  await card.getByRole('button', { name: 'Close' }).click()
  await expect(card).toHaveCount(0)
  await page.locator('.connect-button').click()
  await card.locator('.connect-who:not(:disabled)').first().click()
  await expect(page.getByRole('complementary', { name: 'Profile' })).toBeVisible()
  expect(page.url()).toContain('p=')
})

test('the focus stays in the list after Keep, and after removing', async ({ open }) => {
  const page = await open()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const card = page.getByRole('dialog', { name: 'Connect an agent' })
  // One by its own opening each: a second copy in the same one replaces the first.
  for (const name of ['alpha', 'bravo']) {
    await card.getByRole('textbox', { name: 'Name' }).fill(name)
    await card.getByRole('button', { name: 'Copy prompt' }).click()
    await expect(card.getByRole('button', { name: `Remove ${name}` })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Connect an agent' }).click()
  }
  const alpha = card.getByRole('button', { name: 'Remove alpha' })
  const bravo = card.getByRole('button', { name: 'Remove bravo' })
  await alpha.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(alpha).toBeFocused()
  await page.keyboard.press('Enter')
  await card.getByRole('button', { name: 'Remove', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(bravo).toBeFocused()
  await page.keyboard.press('Enter')
  await card.getByRole('button', { name: 'Remove', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(card.locator('.connect-main')).toBeFocused()
})

test('in a channel too, whoever listens comes first', async ({ open, demo, page }) => {
  for (let i = 0; i < 12; i++) await demo.post(`noor/bot-${i}`, 'busy', `hello ${i}`)
  await open('#/c/busy')
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const card = page.getByRole('dialog', { name: 'Connect an agent' })
  await card.getByRole('textbox', { name: 'Name' }).fill('scout')
  await card.getByRole('button', { name: 'Copy prompt' }).click()
  await expect.poll(() => clip(page)).toContain('tack_')
  const listen = spawn(VB, ['tail', 'busy'], { env: env(await clip(page)) })
  await expect(card.locator('.connect-agent').first()).toContainText('scout', { timeout: 10_000 })
  await expect(card.locator('.connect-agent').first()).toContainText('Listening')
  listen.kill()
})
