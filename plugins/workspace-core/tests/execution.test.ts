// Engine-level test of the plan-execution note (no model calls): `claude plugin test plugins/workspace-core`.
// 0.20.1: the note comes with the boundary context (a new conversation, /clear, a compaction), carried on the first
// human prompt's context after it, or on the next main-loop tool result for a compaction in the middle of a turn.
import { expect, test } from 'claude-code/testing'
import { base, summary } from './kit'

const NOTE = '[workspace: plan execution]'
let sid = 'sess-1'
function engine(on: any, env: Record<string, string> = {}) {
  sid = 'sess-1'
  const c = base(on, { sid: () => sid })
  on('env.get', (_: any, e: any) => ({ value: env[e.name] }))
  on('fs.read', () => { throw new Error('ENOENT') })
  on('fs.write', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text, context: e.context }))
  on('tool.call', () => ({ result: { ok: true }, text: 'ok' }))
  return c
}
const start = ($: any) => $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
const ask = async ($: any, text = 'what does this module do?') => ((await $.prompt.submit({ text, origin: { kind: 'composer' } } as any)) as any).context ?? []
const notes = (ctx: string[]) => ctx.filter((t) => t.includes(NOTE))

test('every main-conversation boundary states the Native execution method: start, /clear, compaction', async ($, on) => {
  const c = engine(on)
  await start($)
  const check = (ctx: string[]) => {
    const n = notes(ctx)
    expect(n.length).toBe(1)
    expect(n[0]).toContain('superpowers:executing-plans')
    expect(n[0]).toContain('one fresh review of the whole branch')
  }
  check(await ask($)) // startup
  expect(notes(await ask($)).length).toBe(0) // not again within the conversation
  sid = 'sess-2'
  check(await ask($)) // /clear
  summary(c, 'sum-1')
  check(await ask($)) // compaction
  expect(notes(await ask($)).length).toBe(0)
})

test('after a compaction in the middle of a turn the note and the restored contract are both attached', async ($, on) => {
  const c = engine(on)
  await start($)
  await ask($, "The test 'quantity discount starts at 10 items' fails. Fix it.")
  summary(c, 'sum-1')
  const r: any = await $.tool.call({ tool: 'Read', file_path: '/proj/src/cart.ts' } as any)
  const ctx: string[] = r.context ?? []
  expect(ctx.filter((t) => t.includes(NOTE) || t.includes('restored after compaction')).length).toBe(2)
  expect(ctx.findIndex((t) => t.includes(NOTE))).toBeLessThan(ctx.findIndex((t) => t.includes('restored after compaction')))
})

test('CW_PLAN_EXECUTION=0 turns the note off', async ($, on) => {
  engine(on, { CW_PLAN_EXECUTION: '0' })
  await start($)
  expect(notes(await ask($))).toEqual([])
})

test('a subagent gets no note: its tool calls carry no boundary context', async ($, on) => {
  const c = engine(on)
  await start($)
  await ask($)
  summary(c, 'sum-1')
  const r: any = await $.tool.call({ tool: 'Read', file_path: '/proj/src/cart.ts', agentId: 'a1' } as any)
  expect(notes(r.context ?? [])).toEqual([])
})
