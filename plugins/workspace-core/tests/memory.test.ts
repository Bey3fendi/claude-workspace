// Engine-level tests of md-memory (no model calls): `claude plugin test plugins/workspace-core`.
// 0.20.1: what SessionStart attached comes with the boundary context on the first human prompt after a new
// conversation, /clear or a compaction; what PostToolUse attached rides on the tool result; the PreCompact snapshot is
// written when an automatic compaction is seen; Stop's work runs at turn.complete.
import { expect, test } from 'claude-code/testing'
import { base, summary } from './kit'

const ROOT = '/proj'
const SESSION = `${ROOT}/.memory/session.md`
const CONTEXT = `${ROOT}/.memory/context.md`
const DECISIONS = `${ROOT}/.memory/decisions.md`

let sid = 'sess-1'
function engine(on: any, files: Record<string, string>, env: Record<string, string> = {}) {
  sid = 'sess-1'
  const c = base(on, { sid: () => sid })
  on('env.get', (_: any, e: any) => ({ value: { CW_PLAN_EXECUTION: '0', ...env }[e.name] }))
  on('session.root', () => ({ value: ROOT }))
  on('fs.read', (_: any, e: any) => { if (!(e.path in files)) throw new Error('ENOENT'); return { value: files[e.path] } })
  on('fs.write', (_: any, e: any) => { if (String(e.path).startsWith(ROOT)) files[e.path] = e.text; return { value: undefined } })
  on('process.run', (_: any, e: any) => ({ value: { exitCode: 0, stdout: e.argv.includes('log') ? 'abc1234 last change' : ' M src/cart.js', stderr: '' } }))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text, context: e.context }))
  on('tool.call', () => ({ result: { ok: true }, text: 'ok' }))
  on('turn.complete', () => ({ text: '' }))
  return c
}
const start = ($: any) => $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
// The memory text a prompt carries: the boundary context's [md-memory] entries.
const ask = async ($: any, text = 'what does this module do?') =>
  (((await $.prompt.submit({ text, origin: { kind: 'composer' } } as any)) as any).context ?? []).filter((t: string) => t.includes('[md-memory]')) as string[]
const touch = async ($: any, file_path: string) => ((await $.tool.call({ tool: 'Read', file_path } as any)) as any).context ?? []

const LOG = '# Session log\n\nheader\n\n## 2026-11-10 17:00 · cart work\n- Goal: fix totals\n- Next step: coupon clamp\n'
const CTX = '# Context\n\n## Cart\n<!-- paths: src/cart.js, src/{coupons,tax}.js -->\n- Prices are integer cents.\n\n## Untagged\n- never injected\n'
const DEC = '# Decisions\n\n## Clamp at zero\n<!-- paths: src/coupons.js -->\n- Decision: totals never go negative.\n'

test('the boundary context loads the rules and session.md on startup, clear and compact', async ($, on) => {
  const c = engine(on, { [SESSION]: LOG })
  await start($)
  const check = (mem: string[]) => {
    const text = mem.join('\n')
    expect(text).toContain('[md-memory] Project memory lives in .memory/')
    expect(text).toContain('## 2026-11-10 17:00 · cart work')
  }
  check(await ask($)) // startup
  expect(await ask($)).toEqual([]) // once per conversation
  sid = 'sess-2'
  check(await ask($)) // clear
  summary(c, 'sum-1')
  check(await ask($)) // compact
})

test('when CLAUDE.md imports the workspace file, the rules are not attached twice (the log still is)', async ($, on) => {
  const IMPORT = '# Mine\n\n<!-- >>> claude-workspace (managed) >>> -->\n@.claude/workspace/CLAUDE.workspace.md\n<!-- <<< claude-workspace (managed) <<< -->\n'
  engine(on, { [SESSION]: LOG, [`${ROOT}/CLAUDE.md`]: IMPORT, [`${ROOT}/.claude/workspace/CLAUDE.workspace.md`]: '# W\n## Memory\n## Coding guidelines (Karpathy)\n' })
  await start($)
  const text = (await ask($)).join('\n')
  expect(text).not.toContain('[md-memory] Project memory lives in .memory/')
  expect(text).toContain('## 2026-11-10 17:00 · cart work')
})

test('an empty session log and an imported CLAUDE.md attach no memory text at all', async ($, on) => {
  engine(on, { [`${ROOT}/CLAUDE.local.md`]: '<!-- >>> claude-workspace (managed) >>> -->\n@.claude/workspace/CLAUDE.workspace.md\n<!-- <<< claude-workspace (managed) <<< -->\n' })
  await start($)
  expect(await ask($)).toEqual([])
})

test('without session.md only the rules are attached', async ($, on) => {
  engine(on, {})
  await start($)
  const mem = await ask($)
  expect(mem.length).toBe(1)
  expect(mem[0]).not.toContain('Project session log')
})

test('CW_MEMORY=0 turns memory off', async ($, on) => {
  engine(on, { [SESSION]: LOG }, { CW_MEMORY: '0' })
  await start($)
  expect(await ask($)).toEqual([])
})

test('touching a file injects matching sections once per session, again after /clear', async ($, on) => {
  engine(on, { [CONTEXT]: CTX, [DECISIONS]: DEC })
  await start($)
  await ask($)
  const text = (await touch($, `${ROOT}/src/coupons.js`)).join('\n')
  expect(text).toContain('Notes that apply to src/coupons.js')
  expect(text).toContain('## Cart') // brace glob src/{coupons,tax}.js
  expect(text).toContain('## Clamp at zero')
  expect(text).not.toContain('never injected')
  expect(await touch($, `${ROOT}/src/coupons.js`)).toEqual([])
  expect(await touch($, `${ROOT}/README.md`)).toEqual([])
  sid = 'sess-2' // /clear: the next prompt starts the new conversation
  await ask($)
  expect((await touch($, `${ROOT}/src/cart.js`)).join('\n')).toContain('## Cart')
})

test('an automatic compaction appends a mechanical snapshot when it is seen; /compact does not', async ($, on) => {
  const files: Record<string, string> = { [SESSION]: LOG }
  const c = engine(on, files)
  await start($)
  await ask($)
  // /compact as the transcript records it: the summary row, then the command's own row (seen 2026-12-18)
  summary(c, 'sum-manual')
  c.rows.push({ role: 'user', text: '<command-name>/compact</command-name>\n<command-message>compact</command-message>', toolUses: [], uuid: 'cmd-compact' })
  c.rows.push({ role: 'user', text: 'go on with the coupon work', toolUses: [], uuid: 'p2' })
  await ask($)
  expect(files[SESSION]).toBe(LOG)
  // a later automatic compaction, with that /compact row still among the recent rows, is not taken for a manual one
  c.rows.push({ role: 'assistant', text: 'done', toolUses: [], uuid: 'a2' })
  summary(c, 'sum-auto')
  await ask($)
  expect(files[SESSION]).toContain('· auto-snapshot (auto)')
  expect(files[SESSION]).toContain('- Last commit: abc1234 last change')
  expect(files[SESSION]).toContain('  - M src/cart.js')
  expect(files[SESSION].startsWith(LOG)).toBe(true)
})

test('a compaction in the middle of a turn writes the snapshot at the next tool call', async ($, on) => {
  const files: Record<string, string> = { [SESSION]: LOG }
  const c = engine(on, files)
  await start($)
  await ask($)
  summary(c, 'sum-auto')
  await touch($, `${ROOT}/src/cart.js`)
  expect(files[SESSION]).toContain('· auto-snapshot (auto)')
})

test('the end of a request trims session.md to the cap, dropping the oldest blocks', async ($, on) => {
  const blocks = Array.from({ length: 30 }, (_, i) => `## 2026-11-${String(i + 1).padStart(2, '0')} 10:00 · block ${i}\n- Goal: g\n- Next step: n\n`).join('\n')
  const files: Record<string, string> = { [SESSION]: '# Session log\n\n' + blocks }
  engine(on, files, { CW_MEMORY_MAX_LINES: '40' })
  await start($)
  await ask($)
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'done' } as any)
  const lines = files[SESSION].split('\n').length - 1
  expect(lines <= 40).toBe(true)
  expect(files[SESSION]).toContain('# Session log')
  expect(files[SESSION]).toContain('block 29')
  expect(files[SESSION]).not.toContain('block 0\n')
})
