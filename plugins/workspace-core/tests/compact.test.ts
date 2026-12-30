// Engine-level test of the Phase 4 compaction restore (no model calls): `claude plugin test plugins/workspace-core`.
// 0.20.1: a compaction is seen in the conversation (its summary row, tests/kit.ts summary()); in the middle of a turn
// the next main-loop tool call carries the restored contract on its result.
import { expect, test } from 'claude-code/testing'
import { base, kept, summary } from './kit'

let seen: string[] = []
function engine(on: any) {
  const c = base(on, { sid: () => 'sess-1' })
  // CW_PLAN_EXECUTION=0: these tests are about the restore; execution.test.ts covers the plan-execution note.
  on('env.get', (_: any, e: any) => ({ value: e.name === 'CW_PLAN_EXECUTION' ? '0' : undefined }))
  on('fs.write', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', (_: any, e: any) => { seen = [...(e.context ?? [])]; return { text: e.text, context: e.context } })
  on('tool.call', () => ({ result: { ok: true }, text: 'ok' }))
  return c
}
const ask = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } })
const read = async ($: any) => (((await $.tool.call({ tool: 'Read', file_path: '/proj/README.md' } as any)) as any).context ?? []) as string[]
const restored = (xs: string[]) => xs.filter((x) => x.includes('restored after compaction'))

test('after compaction the active request contract is re-attached', async ($, on) => {
  const c = engine(on)
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false } as any)
  await ask($, "The test 'quantity discount starts at 10 items' fails. Fix it.")
  summary(c, 'sum-1')
  const ctx = await read($)
  expect(restored(ctx).length).toBe(1)
  expect(restored(ctx)[0]).toContain('[workspace contract: debug, restored after compaction]')
  expect(restored(await read($))).toEqual([]) // once per compaction
})

test('a compaction in a turn that keeps many recent messages is seen at the next tool call, once', async ($, on) => {
  const c = engine(on)
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false } as any)
  await ask($, "The test 'quantity discount starts at 10 items' fails. Fix it.")
  summary(c, 'sum-1')
  kept(c, 130)
  expect(restored(await read($)).length).toBe(1)
  expect(restored(await read($))).toEqual([])
})

test('no restore on a normal start, or for a trivial request', async ($, on) => {
  const c = engine(on)
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false } as any)
  await ask($, 'What does this repo do?')
  expect(restored(seen)).toEqual([])
  summary(c, 'sum-2')
  expect(restored(await read($))).toEqual([])
})

test('a compaction seen at the next prompt brings no restore: that prompt gets its own contract', async ($, on) => {
  const c = engine(on)
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false } as any)
  await ask($, "The test 'quantity discount starts at 10 items' fails. Fix it.")
  summary(c, 'sum-3')
  await ask($, 'Now add a changelog entry for the release.')
  expect(restored(seen)).toEqual([])
})
