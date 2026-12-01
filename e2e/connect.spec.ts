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
  await expect(page.locator('.connect-see pre')).not.toContainText('tack_')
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
      const box = (await card.boundingBox())!
      expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true)
      expect(await card.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true)
      await expect(card.getByRole('button', { name: 'Copy prompt' })).toBeInViewport()
    }
    if (many === 300) {
      await card.getByRole('textbox', { name: 'Find an agent' }).fill('bot-217')
      await expect(card.locator('.connect-agent')).toHaveCount(1)
    }
  })
