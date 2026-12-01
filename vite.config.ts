import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  base: '/',
  build: { outDir: 'dist/app', target: 'es2024', assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 },
  test: { include: ['test/**/*.test.ts'] },
})
