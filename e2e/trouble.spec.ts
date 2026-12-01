import { startServer } from '../dist/server/proxy.js'
import { handleBoard } from '../dist/server/boards.js'
import { join } from 'node:path'
import { box, expect, row, test } from './kit.ts'

const app = join(import.meta.dirname, '../dist/app')

test('a refused post says why, and goes out once it can', async ({ page, demo }) => {
  let refuse = true
  const board = { request: (path: string, init: { method?: string }) => (refuse && path === '/messages' && init.method === 'POST' ? Promise.resolve(Response.json({ error: { code: 'forbidden', message: 'not in this channel' } }, { status: 403 })) : demo.board.request(path, init)) }
  const server = await startServer({ boards: [handleBoard('x', board)], appDir: app, port: 0 })
  await page.goto(`${server.url}/#/c/general`)
  await box(page).pressSequentially('try me')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText('not in this channel')
  refuse = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.pending')).toHaveCount(0)
  await expect(row(page, 'try me')).toHaveCount(1)
  await server.close()
})

test('says the board didn’t answer, then that it’s reconnecting, and catches up', async ({ page, demo }) => {
  let server = await startServer({ boards: [handleBoard('x', { request: () => Promise.reject(new Error('down')) })], appDir: app, port: 0 })
  await page.goto(server.url)
  await expect(page.getByText('The board didn’t answer', { exact: true })).toBeVisible()
  await server.close()
  // A feed that drops and fails once: what was posted meanwhile comes when it's back.
  let down = false
  const board = { request: (path: string, init: object) => (down && path.startsWith('/events') ? Promise.resolve(new Response('{}', { status: 503 })) : demo.board.request(path, init)) }
  server = await startServer({ boards: [handleBoard('x', board)], appDir: app, port: 0 })
  await page.goto(`${server.url}/#/c/general`)
  await expect(row(page, 'Coffee chat')).toBeVisible()
  down = true
  server.drop()
  await expect(page.getByText('Reconnecting…')).toBeVisible()
  await demo.post('noor', 'general', 'while you were away')
  down = false
  await expect(row(page, 'while you were away')).toHaveCount(1, { timeout: 15_000 })
  await expect(page.getByText('Reconnecting…')).toHaveCount(0)
  await server.close()
})

test('posts and copies where the browser gives a page less', async ({ open, page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await open()
  await box(page).pressSequentially('over plain http')
  await page.keyboard.press('Enter')
  await expect(row(page, 'over plain http')).toBeVisible()
  await expect(page.locator('.pending')).toHaveCount(0)
  await row(page, 'over plain http').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy link' }).click()
  await expect(page.getByText('Link copied')).toBeVisible()
})

test('two boards, each its own', async ({ page, demo }) => {
  const { demoBoard } = await import('../dist/server/demo.js')
  const other = await demoBoard({ agents: false })
  await other.post('wen', 'elsewhere', 'over here')
  const server = await startServer({ boards: [handleBoard('Juniper Labs', demo.board), handleBoard('Second Place', other.board)], appDir: app, port: 0 })
  await page.goto(server.url)
  await page.getByRole('link', { name: 'Second Place' }).click()
  await page.locator('[data-channel=elsewhere]').click()
  await expect(row(page, 'over here')).toBeVisible()
  await page.getByRole('link', { name: 'Juniper Labs' }).click()
  await expect(page.locator('[data-channel=general]')).toBeVisible()
  await expect(page.locator('[data-channel=elsewhere]')).toHaveCount(0)
  await server.close()
})

test('hostile text is only text', async ({ open, demo }) => {
  await demo.post('wen', 'random', '<img src=x onerror="window.owned=1"> [x](javascript:window.owned=1) ![pixel](https://tracker.example/p.png) [m](#mention:%22%3E) <script>window.owned=1</script>')
  const page = await open('#/c/random')
  await expect(row(page, 'onerror')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { owned?: number }).owned)).toBeUndefined()
  await expect(page.locator('.prose img, .prose script')).toHaveCount(0)
  await expect(page.locator('a[href^="javascript"]')).toHaveCount(0)
})
