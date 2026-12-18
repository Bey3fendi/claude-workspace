// Engine-level test of /ci (no model calls): `claude plugin test plugins/workspace-core`.
// The command's request is a debug request: contract, Ponytail's rule when active, and the root-cause gate.
// 0.20.1: /ci is a command the workspace registers; what the model reads is the command result's context.
import { expect, test } from 'claude-code/testing'
import { base } from './kit'

let reply = ''
let ponytail: string | null = null
function engine(on: any, env: Record<string, string> = {}) {
  base(on)
  on('env.get', (_: any, e: any) => ({ value: { HOME: '/home/t', CW_PLAN_EXECUTION: '0', CW_MEMORY: '0', ...env }[e.name] }))
  on('session.root', () => ({ value: '/proj' }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('fs.read', (_: any, e: any) => { if (ponytail && String(e.path).startsWith('/home/t/.claude/ponytail-modes/')) return { value: ponytail }; throw new Error('ENOENT') })
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('tool.call', () => ({ result: { ok: true }, text: 'ok' }))
  on('ui.status', () => ({ value: undefined }))
  on('turn.step', async function* (_: any, e: any) {
    yield { kind: 'text', index: 0, text: reply, ref: 1 }
    return { turnId: e.turnId, index: e.index, answer: reply, toolUses: [], stopReason: 'end_turn', usage: null }
  })
}
const ci = async ($: any) => {
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  const r: any = await $.command.run({ command: 'ci', args: '' })
  return { line: r.text as string, text: (r.context ?? []).join('\n\n') as string }
}
const say = async ($: any, text: string) => { reply = text; for await (const _c of $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 })) { /* drain */ } }
const edit = async ($: any, file_path: string) => ((await $.tool.call({ tool: 'Edit', file_path, old_string: 'a', new_string: 'b' } as any)) as any).deny

test('/ci carries the debug contract, and the gate holds the first source edit until the root cause is stated', async ($, on) => {
  engine(on)
  const { line, text } = await ci($)
  expect(line).toContain('CI check started')
  expect(text).toContain('# Check CI') // the command's instructions (lib/commands.mjs) come first
  expect(text).toContain('[workspace contract: debug]')
  expect(text).toContain('superpowers:systematic-debugging')
  await say($, 'The CI build fails; reading the log.')
  expect(String(await edit($, '/proj/src/sink.cpp'))).toContain('[workspace gate: root cause first]')
  expect(await edit($, '/proj/tests/sink_test.cpp')).toBeUndefined() // tests are never held
  await say($, 'Root cause: src/sink.cpp:42 — the path is built without the directory, so open() fails.')
  expect(await edit($, '/proj/src/sink.cpp')).toBeUndefined()
})

test('with Ponytail active (its mode file for this project), its rule rides with the /ci contract', async ($, on) => {
  ponytail = 'full'
  try {
    engine(on)
    expect((await ci($)).text).toContain('[workspace · ponytail full] Smallest complete change')
  } finally { ponytail = null }
})

test('CW_CONTRACTS=0 and CW_GATES=0 are honoured', async ($, on) => {
  engine(on, { CW_CONTRACTS: '0', CW_GATES: '0' })
  expect((await ci($)).text).not.toContain('[workspace contract')
  await say($, 'Fixing.')
  expect(await edit($, '/proj/src/sink.cpp')).toBeUndefined()
})

test('the three commands register at session start', async ($, on) => {
  const c = base(on)
  on('env.get', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => { throw new Error('ENOENT') })
  on('fs.write', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false } as any)
  expect(c.registered).toEqual(['topic', 'explain', 'ci'])
})
