import { test as base, expect, type Page } from '@playwright/test'
import { join } from 'node:path'
// The server as it's built: each test has a board of its own.
import { demoBoard } from '../dist/server/demo.js'
import { handleBoard } from '../dist/server/boards.js'
import { Passes } from '../dist/server/passes.js'
import { startServer } from '../dist/server/proxy.js'

export type Demo = Awaited<ReturnType<typeof demoBoard>>
export const test = base.extend<{ demo: Demo; url: string; open: (hash?: string) => Promise<Page>; errors: string[] }>({
  demo: async ({}, use) => {
    const demo = await demoBoard({ agents: false })
    await use(demo)
    demo.stop()
  },
  url: async ({ demo }, use) => {
    const server = await startServer({ boards: [handleBoard('Juniper Labs', demo.board, new Passes())], appDir: join(import.meta.dirname, '../dist/app'), port: 0 })
    await use(server.url)
    await server.close()
  },
  errors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
    await use(errors)
    expect(errors).toEqual([])
  },
  open: async ({ page, url, errors: _ }, use) => {
    await use(async (hash = '#/c/general') => {
      await page.goto(`${url}/${hash}`)
      await page.waitForSelector('.app')
      return page
    })
  },
})
export { expect }
export const box = (page: Page, name = /^Message #/) => page.getByRole('textbox', { name })
export const row = (page: Page, text: string | RegExp) => page.locator('.message', { hasText: text })
