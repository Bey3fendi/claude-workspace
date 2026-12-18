// Engine-level tests of the workspace driving Ponytail (no model calls), and of CW_OFF.
// `claude plugin test plugins/workspace-core`. Hooks registered here stand for the engine beneath workspace-core.
// 0.20.1: Ponytail's level is read from its mode file for this project (no SessionStart text to watch); the rule after
// a first source edit rides on the tool result's context; the closing ask is a follow-up the workspace queues at
// turn.complete (a Stop block until 0.20.0).
import { expect, test } from 'claude-code/testing'
import { base } from './kit'

const ROOT = '/proj'
let reply = '' // what the stand-in model "says" on the next step
let mode: string | null = null // Ponytail's mode file for ROOT (ponytail-modes/<sha256(root)>)
let queued: string[] = [] // prompts the workspace queued ($.prompt.submit, not typed)

function engine(on: any, env: Record<string, string> = {}) {
  mode = null; queued = []
  base(on)
  on('env.get', (_: any, e: any) => ({ value: { HOME: '/home/t', CW_PLAN_EXECUTION: '0', CW_GATES: '0', CW_MEMORY: '0', ...env }[e.name] }))
  on('session.root', () => ({ value: ROOT }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('fs.read', (_: any, e: any) => { if (mode && String(e.path).startsWith('/home/t/.claude/ponytail-modes/')) return { value: mode }; throw new Error('ENOENT') })
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('prompt.submit', (_: any, e: any) => { if (e.origin?.kind !== 'composer') queued.push(e.text); return { text: e.text, context: e.context } })
  on('tool.call', () => ({ result: { ok: true }, text: 'ok' }))
  on('ui.status', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_: any, e: any) {
    yield { kind: 'text', index: 0, text: reply, ref: 1 }
    return { turnId: e.turnId, index: e.index, answer: reply, toolUses: [], stopReason: 'end_turn', usage: null }
  })
}

// Ponytail turned on for this project: what its own hooks write to its mode file.
const ponytailStarts = (_: any, level = 'full') => { mode = level }
const ask = async ($: any, text: string) => ((await $.prompt.submit({ text, origin: { kind: 'composer' } })) as any)
const say = async ($: any, text: string) => { reply = text; for await (const _c of $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 })) { /* drain */ } }
const edit = ($: any, file_path: string) => $.tool.call({ tool: 'Edit', file_path, old_string: 'a', new_string: 'b' } as any)
const ctxOf = (r: any) => (r?.context ?? []).join('\n')
// The answer ends: turn.complete; returns what the workspace queued as a follow-up (null when nothing).
const done = async ($: any) => {
  const before = queued.length
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: reply } as any)
  return queued.slice(before).join('\n') || null
}

test('a code request carries the Ponytail rule with its contract, at the announced level', async ($, on) => {
  engine(on)
  await ponytailStarts($, 'ultra')
  const r = await ask($, 'Add a bulk discount option to the cart.')
  expect(ctxOf(r)).toContain('[workspace contract: feature]')
  expect(ctxOf(r)).toContain('[workspace · ponytail ultra] Smallest complete change')
})

test('without Ponytail announced, or after "stop ponytail", nothing is added', async ($, on) => {
  engine(on)
  expect(ctxOf(await ask($, 'Add a bulk discount option to the cart.'))).not.toContain('ponytail')
  await ponytailStarts($)
  expect(ctxOf(await ask($, 'stop ponytail'))).not.toContain('ponytail ')
  mode = 'off' // Ponytail's own hook writes its mode file
  expect(ctxOf(await ask($, 'Add a bulk discount option to the cart.'))).not.toContain('ponytail')
})

test('"stop ponytail" holds while Ponytail\'s mode file does not change; a new write to it moves the level again', async ($, on) => {
  engine(on)
  await ponytailStarts($)
  expect(ctxOf(await ask($, 'Add a bulk discount option to the cart.'))).toContain('[workspace · ponytail full]')
  await ask($, 'stop ponytail') // Ponytail's own hook did not run (for one, skipped by an organization's policy): the file still says full
  expect(ctxOf(await ask($, 'Add a coupon field to the cart.'))).not.toContain('ponytail')
  mode = 'lite' // Ponytail writes its file again
  expect(ctxOf(await ask($, 'Add a gift note to the cart.'))).toContain('[workspace · ponytail lite]')
})

test('a review goes to ponytail-review, an audit to ponytail-audit', async ($, on) => {
  engine(on)
  await ponytailStarts($)
  expect(ctxOf(await ask($, 'Review src/cart.js please.'))).toContain('ponytail:ponytail-review')
  expect(ctxOf(await ask($, 'Audit the codebase and tell me what can I delete.'))).toContain('ponytail:ponytail-audit')
})

test('a request with no class gets the rule once, after its first source edit', async ($, on) => {
  engine(on)
  await ponytailStarts($)
  expect(ctxOf(await ask($, 'yes keep going with Task 3'))).not.toContain('ponytail')
  expect(ctxOf(await edit($, `${ROOT}/README.md`))).not.toContain('ponytail')
  expect(ctxOf(await edit($, `${ROOT}/src/a.ts`))).toContain('[workspace · ponytail full]')
  expect(ctxOf(await edit($, `${ROOT}/src/b.ts`))).not.toContain('ponytail')
})

test('the closing line is asked for once when code changed and the answer has none', async ($, on) => {
  engine(on)
  await ponytailStarts($)
  await ask($, 'Add a bulk discount option to the cart.')
  await edit($, `${ROOT}/src/cart.ts`)
  await say($, 'Done: the discount applies from 10 items.')
  expect(String(await done($))).toContain('closing line Ponytail asks for')
  await say($, 'Not checked: the coupon path; risk: none known.')
  expect(await done($)).toBeNull() // the answer to the workspace's own follow-up is not asked again
})

test('no ask when the answer has the line, when no code changed, or with CW_PONYTAIL_CLOSE=0', async ($, on) => {
  engine(on)
  await ponytailStarts($)
  await ask($, 'Add a bulk discount option to the cart.')
  await edit($, `${ROOT}/src/cart.ts`)
  await say($, 'Done.\n\nSkipped: the coupon path is untested.')
  expect(await done($)).toBeNull()
  await ask($, 'Update the README wording.')
  await edit($, `${ROOT}/README.md`)
  await say($, 'Done.')
  expect(await done($)).toBeNull()
})

test('CW_PONYTAIL_CLOSE=0 turns only the ask off', async ($, on) => {
  engine(on, { CW_PONYTAIL_CLOSE: '0' })
  await ponytailStarts($)
  const r = await ask($, 'Add a bulk discount option to the cart.')
  expect(ctxOf(r)).toContain('[workspace · ponytail full]')
  await edit($, `${ROOT}/src/cart.ts`)
  await say($, 'Done.')
  expect(await done($)).toBeNull()
})

test('CW_OFF=1: no contract, no Ponytail rule, no hold, no follow-up', async ($, on) => {
  engine(on, { CW_OFF: '1', CW_GATES: '1' })
  await ponytailStarts($)
  const r = await ask($, 'The checkout crashes with a TypeError. Fix it.')
  expect(ctxOf(r)).toBe('')
  expect(((await edit($, `${ROOT}/src/cart.ts`)) as any).deny).toBeUndefined()
  await say($, 'Done.')
  expect(await done($)).toBeNull()
})
