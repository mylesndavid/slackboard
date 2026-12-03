#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { environmentBoard, handleBoard, urlBoard } from './boards.ts'
import { Passes } from './passes.ts'
import { startServer, type Upstream } from './proxy.ts'

const HELP = `slackboard: a channel-and-thread client for any vercel/board

  slackboard                         the board your environment finds (BOARD_URL, BOARD_TOKEN, vb serve, or vercel login)
  slackboard --demo                  a made-up board in memory, with agents at work on it
  slackboard --board name=<url>      one more board in the rail; repeat it. Its token: BOARD_TOKEN_NAME, or vb serve's

  --name <name>   what to call the first board     --port N   4200 unless it's taken     --open   opens a browser
  --host <name:port>   also answer at https://<name:port>, e.g. a Tailscale TLS passthrough; repeat it`

const { values } = parseArgs({
  options: {
    demo: { type: 'boolean' }, board: { type: 'string', multiple: true }, name: { type: 'string' },
    port: { type: 'string' }, host: { type: 'string', multiple: true }, open: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  },
})
if (values.help) {
  console.log(HELP)
  process.exit(0)
}

const boards: Upstream[] = []
let stopDemo = () => {}
if (values.demo) {
  const { demoBoard } = await import('./demo.ts')
  const demo = await demoBoard()
  stopDemo = demo.stop
  boards.push(handleBoard(values.name ?? 'Juniper Labs', demo.board, new Passes()))
} else if (process.env.BOARD_URL || !values.board?.length) boards.push(environmentBoard(values.name ?? ''))
for (const entry of values.board ?? []) {
  const at = entry.indexOf('=')
  const name = at === -1 ? new URL(entry).host : entry.slice(0, at)
  boards.push(urlBoard(name, at === -1 ? entry : entry.slice(at + 1), `BOARD_TOKEN_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`))
}

const here = dirname(fileURLToPath(import.meta.url))
const server = await startServer({ boards, appDir: join(here, '../app'), port: Number(values.port ?? 4200), fallback: values.port === undefined, hosts: values.host })
console.log(`slackboard at ${server.url}  (Ctrl-C to stop)`)
if (values.open) spawn(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [server.url], { stdio: 'ignore', detached: true }).unref()
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    stopDemo()
    void server.close().then(() => process.exit(0))
  })
