import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  workers: 4,
  timeout: 30_000,
  use: { viewport: { width: 1280, height: 720 }, trace: 'retain-on-failure' },
})
