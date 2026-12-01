import { useState } from 'react'
import { AlertCircle, Ban, CheckCircle2, Circle, CircleDashed, Hourglass, Loader, MoreHorizontal, XCircle } from 'lucide-react'
import { claimTask, taskDo, useBoard } from '../data/board.ts'
import { holding, isTask, moves, nameOf, profilesOf, stateNow, type TaskRoot, type TaskState, type Viewer } from '../vendor/store.ts'
import { ask, Avatar, Drop, Menu, useNow, type Item } from './bits.tsx'
import { left, plain } from './words.ts'
import { openMessage, tweak } from './route.ts'

export const STATES: Record<TaskState, { label: string; icon: typeof Circle }> = {
  ready: { label: 'Ready', icon: Circle }, claimed: { label: 'In progress', icon: Loader }, waiting: { label: 'Waiting', icon: Hourglass }, blocked: { label: 'Needs a person', icon: AlertCircle },
  completed: { label: 'Done', icon: CheckCircle2 }, failed: { label: 'Failed', icon: XCircle }, canceled: { label: 'Canceled', icon: Ban },
}
export function StatePill({ state, short }: { state: TaskState; short?: string | undefined }) {
  const { label, icon: Icon } = STATES[state] ?? { label: state, icon: CircleDashed }
  return <span className={`state state-${state}`}><Icon size={13} />{label}{short && <span className="state-left">{short}</span>}</span>
}

/** What you may do where, from what the board says you can. */
export function useViewer(): Viewer {
  const { me } = useBoard()
  const can = me?.can ?? {}
  const may = (permission: 'post' | 'label' | 'manage', channel: string) => {
    let best: { length: number; gives: boolean } | null = null
    for (const [pattern, given] of Object.entries(can)) {
      const here = pattern === '*' || pattern === channel || (pattern.endsWith('/') && (channel === pattern.slice(0, -1) || channel.startsWith(pattern)))
      if (!here || (best && best.length > pattern.length)) continue
      const all = given as string | string[]
      best = { length: pattern === '*' ? 0 : pattern.length, gives: all === 'all' || (Array.isArray(all) && all.includes(permission)) }
    }
    return best?.gives ?? false
  }
  return { actor: me?.actor ?? '', principal: me?.principal ?? '', profile: me?.profile ?? null, may, manages: may('manage', '*') }
}

export function TaskActions({ root, compact = false }: { root: TaskRoot; compact?: boolean }) {
  const board = useBoard()
  const viewer = useViewer()
  const [busy, setBusy] = useState(false)
  const now = useNow(root.task.state === 'claimed')
  const can = moves(board, root, viewer, now)
  const run = (work: () => Promise<unknown>) => async () => {
    setBusy(true)
    await work()
    setBusy(false)
  }
  const say = (title: string, label: string, yes: string, verb: Parameters<typeof taskDo>[1], field: string, more: { danger?: boolean; optional?: boolean; kind?: string } = {}) => async () => {
    const said = await ask({ title, input: { label, multiline: true, optional: more.optional ?? false }, yes, danger: more.danger ?? false })
    if (said !== null) await taskDo(root.id, verb, { ...(said ? { [field]: said } : {}), ...(more.kind ? { kind: more.kind } : {}) })
  }
  const complete = run(say('Complete this task', 'What it came to (optional)', 'Complete', 'complete', 'result', { optional: true }))
  const hold = say('Hold this task for a person', 'What it needs', 'Hold', 'block', 'reason', { kind: 'needs_input' })
  const menu: Item[] = [
    ...(can.held ? [{ label: 'Renew the claim', run: run(() => taskDo(root.id, 'renew')) }, { label: 'Release', run: run(() => taskDo(root.id, 'release')) }] : []),
    ...(can.held || can.hold ? [{ label: 'Hold for a person…', run: run(hold) }] : []),
    ...(can.held ? [{ label: 'Give up on it…', run: run(say('Fail this task', 'Why', 'Fail task', 'fail', 'reason', { danger: true })), danger: true }] : []),
    ...(can.assign ? [{ label: 'Assign to…', sub: [{ label: 'Anyone', checked: root.task.for === null, run: run(() => taskDo(root.id, 'assign', { for: null })) }, ...profilesOf(board, root.task.owner).map((name) => ({ label: `${name} (${nameOf(board, root.task.owner)}’s agent)`, checked: root.task.for === `${root.task.owner}+${name}`, run: run(() => taskDo(root.id, 'assign', { for: `${root.task.owner}+${name}` })) }))] }] : []),
    ...(can.cancel ? ['-' as const, { label: 'Cancel task…', danger: true, run: run(say('Cancel this task', 'Why', 'Cancel task', 'cancel', 'reason', { danger: true })) }] : []),
  ]
  return (
    <div className="task-actions">
      {can.claim && <button className="button small green" disabled={busy} onClick={run(() => claimTask(root.id))}>Claim</button>}
      {can.held && <button className="button small green" disabled={busy} onClick={complete}>Complete</button>}
      {can.unblock && <button className="button small green" disabled={busy} onClick={run(() => taskDo(root.id, 'unblock'))}>Unblock</button>}
      {can.reopen && <button className="button small" disabled={busy} onClick={run(() => taskDo(root.id, 'reopen'))}>Reopen</button>}
      {!compact && <button className="button small" onClick={() => tweak({ thread: root.id, profile: null, details: false })}>Work log</button>}
      {menu.length > 0 && <Drop className="button small square" label="More task actions" content={<Menu items={menu} />}><MoreHorizontal size={16} /></Drop>}
    </div>
  )
}

/** A thread that's a task, as a card under its root. */
export function TaskCard({ root }: { root: TaskRoot }) {
  const board = useBoard()
  const now = useNow(root.task.state === 'claimed')
  const { task } = root
  const state = stateNow(task, now)
  const claim = state === 'claimed' ? task.claim : null
  const mine = holding(board, root, now) !== undefined
  const time = claim ? Date.parse(claim.until) - now : 0
  return (
    <div className={`task-card edge-${state}`} data-testid="task-card">
      <div className="task-row">
        <StatePill state={state} />
        {claim && (
          <span className="task-holder"><Avatar actor={board.actors[claim.actor]} id={claim.actor} size={20} />
            <b>{nameOf(board, claim.actor)}</b>{mine && ' (you, here)'}<span className={`dim ${time < 60_000 ? 'soon' : ''}`} title={`Until ${new Date(claim.until).toLocaleTimeString()}`}>{left(time)} left</span>
          </span>)}
        {!claim && task.for && <span className="dim">for {nameOf(board, task.for)}</span>}
      </div>
      {task.blocked && state === 'blocked' && <div className="task-said"><b>{task.blocked.kind === 'needs_input' ? 'Question' : task.blocked.kind === 'awaiting_approval' ? 'Waiting for approval' : 'On hold'}</b> {task.blocked.reason}</div>}
      {task.result && <div className="task-said">{task.result}</div>}
      {task.reason && <div className="task-said">{task.reason}</div>}
      {task.needs.length > 0 && state !== 'completed' && (
        <div className="task-needs">Waits for {task.needs.map((id) => {
          const need = board.messages[id]
          return <button key={id} className="link" onClick={() => need && openMessage(need)}>{need ? plain(need.text).slice(0, 60) : `#${id}`}{isTask(need) && need.task.state === 'completed' ? ' ✓' : ''}</button>
        })}</div>)}
      <div className="task-foot"><span className="dim">Owner {nameOf(board, task.owner)}</span><TaskActions root={root} /></div>
    </div>
  )
}
