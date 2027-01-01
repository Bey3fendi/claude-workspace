// Engine-level tests of the home memory layout (0.20.0, no model calls): `claude plugin test plugins/workspace-core`.
// No session.md; facts records go to the per-session state file; /topic; resume blocks; topic memory.
// 0.20.1: the session-start context rides on the first prompt, /topic is a registered command, what Stop sent Claude
// back with is a follow-up the workspace queues at turn.complete, /clear is a new session id, and a compaction is its
// summary row in the conversation (tests/kit.ts).
import { expect, test } from 'claude-code/testing'
import { base, summary } from './kit'

const ROOT = '/home/u/DefensX'
const STATE = '/state' // CW_STATE_DIR
const WS = `${ROOT}/.claude/workspace.json`
const HOME_JSON = JSON.stringify({ managedBy: 'claude-workspace', memory: { layout: 'home', session: null, topics: 'topics', resume: 'STATUS.md', context: ['topics/*/context.md'], decisions: ['topics/*/decisions.md'] } })
const BLOCK = (topic: string, extra = '') => `# ${topic}: status

## Resume here (as of 2026-12-18)
- Goal: ship the OAuth server.
- Open question: "Doorkeeper or Rodauth?" Options: A) Doorkeeper 6; B) Rodauth
- Files: ${ROOT}/topics/${topic}/specs/design.md
- Verified: spec reviewed.
- Not verified: nothing run.
- Next: write the plan.${extra}
/topic ${topic}

## Log
- 2026-12-17: started
`
const DEC = '# Decisions\n\n## Start with Doorkeeper 6.0.0.rc4\n- Decision: Doorkeeper.\n\n## Tenant check in the token\n<!-- paths: projects/kingpin/** -->\n- Decision: every token carries the tenant.\n'

let status = ''
let sid = 'sess-1'
let seen: string[] = [] // the context the last person's prompt carried
let followups: string[] = [] // prompts the workspace queued
function engine(on: any, files: Record<string, string>, env: Record<string, string> = {}) {
  status = ''; sid = 'sess-1'; seen = []; followups = []
  const c = base(on)
  on('env.get', (_: any, e: any) => ({ value: { CW_PLAN_EXECUTION: '0', CW_GATES: '0', CW_STATE_DIR: STATE, HOME: '/home/u', ...env }[e.name] }))
  on('session.root', () => ({ value: ROOT }))
  on('session.id', () => ({ value: sid }))
  on('ui.status', () => ({ value: undefined }))
  on('fs.read', (_: any, e: any) => { if (!(e.path in files)) throw new Error('ENOENT'); return { value: files[e.path] } })
  on('fs.write', (_: any, e: any) => { if (String(e.path).startsWith(ROOT) || String(e.path).startsWith(STATE)) files[e.path] = e.text; return { value: undefined } })
  on('fs.exists', (_: any, e: any) => ({ value: e.path in files }))
  on('fs.list', (_: any, e: any) => {
    const pre = e.path + '/'
    const names = new Map<string, string>()
    for (const p of Object.keys(files)) if (p.startsWith(pre)) { const rest = p.slice(pre.length); const i = rest.indexOf('/'); names.set(i < 0 ? rest : rest.slice(0, i), i < 0 ? 'file' : 'dir') }
    if (!names.size) throw new Error('ENOENT')
    return { value: [...names].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: Date.now(), isLink: false })) }
  })
  on('process.run', (_: any, e: any) => ({ value: { exitCode: 0, stdout: e.argv.includes('status') ? status : e.argv.includes('log') ? 'abc1234 last change' : '', stderr: '' } }))
  on('prompt.submit', (_: any, e: any) => {
    if (e.origin?.kind === 'composer') seen = [...(e.context ?? [])]; else followups.push(e.text)
    return { text: e.text, context: e.context }
  })
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', (_: any, e: any) => {
    if (e.tool === 'Write' || e.tool === 'Edit') files[e.file_path] = e.content ?? e.new_string ?? ''
    return { result: { ok: true }, text: 'ok' }
  })
  return c
}
const start = ($: any) => $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
const ask = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } })
const write = ($: any, file_path: string, content = 'x') => $.tool.call({ tool: 'Write', file_path, content } as any)
// An edit as Claude makes it: a first edit held for unseen notes is made again (the retry goes through).
const edit = async ($: any, file_path: string, content = 'x') => { const r: any = await write($, file_path, content); return r?.deny ? write($, file_path, content) : r }
const topic = async ($: any, args: string) => { const r: any = await $.command.run({ command: 'topic', args }); return [r.text, ...(r.context ?? [])].join('\n') as string }
// The end of a request: what the workspace sent Claude back with (a queued follow-up), '' when nothing.
const done = async ($: any) => { const n = followups.length; await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'done' }); return followups.slice(n).join('\n') }
const stateOf = (files: Record<string, string>, id = 'sess-1') => JSON.parse(files[`${STATE}/${Object.keys(files).find((p) => p.startsWith(STATE + '/') && p.endsWith(`/${id}.json`))?.slice(STATE.length + 1)}`] ?? 'null')
const home = (extra: Record<string, string> = {}) => ({ [WS]: HOME_JSON, [`${ROOT}/topics/kingpin-mcp/STATUS.md`]: BLOCK('kingpin-mcp'), [`${ROOT}/topics/kingpin-mcp/specs/design.md`]: 'spec', [`${ROOT}/topics/kingpin-mcp/decisions.md`]: DEC, [`${ROOT}/topics/snape-catalog/STATUS.md`]: '# snape\n', ...extra })

test('session start: home rules, no session.md read or written; the project layout is untouched by them', async ($, on) => {
  const files = home({ [`${ROOT}/.memory/session.md`]: '## an old log that must not load' })
  engine(on, files)
  await start($)
  await ask($, 'Hello')
  const text = seen.join('\n')
  expect(text).toContain('there is no session.md')
  expect(text).toContain('/topic <topic>')
  expect(text).not.toContain('an old log that must not load')
})

test('a request that changes files: the facts go to the state file, never to session.md or LOG.md', async ($, on) => {
  const files = home({ [`${ROOT}/LOG.md`]: '# LOG\n' })
  engine(on, files)
  await start($)
  await ask($, 'Update the design spec for the token flow')
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'spec v2')
  await done($)
  expect(files[`${ROOT}/.memory/session.md`]).toBeUndefined()
  expect(files[`${ROOT}/LOG.md`]).toBe('# LOG\n')
  const s = stateOf(files)
  expect(s.topic).toBe('kingpin-mcp') // the first edit under topics/<t>/ sets the topic
  expect(s.records.length).toBe(1)
  expect(s.records[0].files).toEqual(['topics/kingpin-mcp/specs/design.md'])
  expect(s.records[0].topic).toBe('kingpin-mcp')
  expect(s.records[0].title).toBe('Update the design spec for the token flow')
})

test('/topic loads the block, decision titles and changes recorded since by other sessions; sets the topic', async ($, on) => {
  const files = home()
  engine(on, files)
  await start($)
  // another session's state file, in the same state dir as this session's
  await ask($, 'Edit the design') // this session's record, so the state dir exists
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')
  await done($)
  const dir = Object.keys(files).find((p) => p.endsWith('/sess-1.json'))!.replace(/\/sess-1\.json$/, '')
  files[`${dir}/sess-0.json`] = JSON.stringify({ v: 1, topic: 'kingpin-mcp', records: [
    { at: '2026-12-18 09:00', kind: 'request', topic: 'kingpin-mcp', class: 'feature', title: 'consent scope', files: ['topics/kingpin-mcp/specs/x.md'], check: null, recorded: { decisions: [], context: [] } },
    { at: '2026-12-10 09:00', kind: 'request', topic: 'kingpin-mcp', title: 'too old', files: [], check: null },
    { at: '2026-12-18 10:00', kind: 'request', topic: 'snape-catalog', title: 'other topic', files: [], check: null },
  ] })
  sid = 'sess-2' // /clear: a new conversation
  const text = await topic($, 'king')
  expect(text).toContain('[workspace topic kingpin-mcp]'.replace('workspace topic', 'workspace: topic'))
  expect(text).toContain('Open question: "Doorkeeper or Rodauth?"')
  expect(text).not.toContain('## Log')
  expect(text).toContain('- Start with Doorkeeper 6.0.0.rc4')
  expect(text).toContain('- Tenant check in the token')
  expect(text).toContain('consent scope')
  expect(text).not.toContain('too old')
  expect(text).not.toContain('other topic')
  expect(stateOf(files, 'sess-2').topic).toBe('kingpin-mcp')
})

test('/topic with no name, an unknown name or several matches lists the topics and loads nothing', async ($, on) => {
  const files = home({ [`${ROOT}/topics/kingpin-other/STATUS.md`]: '# x\n' })
  engine(on, files)
  await start($)
  const none = await topic($, '')
  expect(none).toContain('No topic was named')
  expect(none).toContain('- kingpin-mcp (resume block as of 2026-12-18)')
  expect(none).toContain('- snape-catalog (no resume block)')
  expect(await topic($, 'zzz')).toContain('No topic matches "zzz"')
  const two = await topic($, 'kingpin')
  expect(two).toContain('matches more than one topic')
  expect(two).not.toContain('snape-catalog')
})

test('/topic in a project without topics says so', async ($, on) => {
  const files: Record<string, string> = {}
  engine(on, files)
  expect(await topic($, 'x')).toContain('This project has no topics')
})

test('after a compaction the current topic\'s block and this conversation\'s records come back; /clear drops the topic', async ($, on) => {
  const files = home()
  const c = engine(on, files)
  await start($)
  await topic($, 'kingpin-mcp')
  await ask($, 'Edit the spec')
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v3')
  await done($)
  summary(c, 'sum-auto') // an automatic compaction, seen at the next prompt
  await ask($, 'Go on')
  expect(stateOf(files).records.map((r: any) => r.kind)).toEqual(['request', 'compact'])
  expect(files[`${ROOT}/.memory/session.md`]).toBeUndefined()
  const text = seen.join('\n')
  expect(text).toContain('Current topic: kingpin-mcp')
  expect(text).toContain('## Resume here (as of 2026-12-18)')
  expect(text).toContain('Edit the spec')
  // /compact (manual): the block comes back, no snapshot record
  summary(c, 'sum-manual', true)
  await ask($, 'Go on again')
  expect(seen.join('\n')).toContain('Current topic: kingpin-mcp')
  expect(stateOf(files).records.map((r: any) => r.kind)).toEqual(['request', 'compact'])
  // /clear: a new session id, a new state file with no topic; nothing comes back after its first compaction
  sid = 'sess-2'
  await ask($, 'Something else')
  expect(seen.join('\n')).not.toContain('Current topic')
  expect(stateOf(files, 'sess-2')?.topic ?? null).toBe(null)
  summary(c, 'sum-after-clear')
  await ask($, 'And after compaction')
  expect(seen.join('\n')).not.toContain('Current topic')
})

test('a changed resume block with defects sends Claude back once, naming them; a complete one passes', async ($, on) => {
  const files = home()
  engine(on, files)
  await start($)
  await ask($, 'Write the handoff')
  await write($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, '# k\n\n## Resume here\n- Goal: x\n- Files: /nope/a.md\n/topic kingpin-mcp\n')
  const r = await done($)
  expect(r).toContain('is not complete')
  expect(r).toContain('no "(as of YYYY-MM-DD)"')
  expect(r).toContain('missing "Open question:"')
  expect(r).toContain('these files do not exist: /nope/a.md')
  expect(await done($)).not.toContain('is not complete') // the answer to the follow-up is not sent back again

  await ask($, 'Write the handoff again')
  await write($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, BLOCK('kingpin-mcp'))
  expect(await done($)).not.toContain('is not complete')
})

test('topic memory: an untagged section covers its topic folder; a tagged one loads for the repo it names', async ($, on) => {
  const files = home({ [`${ROOT}/projects/kingpin/app/token.rb`]: 'code' })
  engine(on, files)
  await start($)
  await ask($, 'Look at the token code')
  const touch = async (file_path: string) => ((await $.tool.call({ tool: 'Read', file_path } as any)) as any).context as string[] | undefined
  const t1 = (await touch(`${ROOT}/projects/kingpin/app/token.rb`))!.join('\n')
  expect(t1).toContain('## Tenant check in the token')
  expect(t1).toContain('(topics/kingpin-mcp/decisions.md)')
  expect(t1).not.toContain('## Start with Doorkeeper')
  expect((await touch(`${ROOT}/topics/kingpin-mcp/specs/design.md`))!.join('\n')).toContain('## Start with Doorkeeper')
  // the memory file itself never triggers notes (a new conversation, so nothing counts as seen)
  sid = 'sess-2'
  await ask($, 'Look again')
  expect(await touch(`${ROOT}/topics/kingpin-mcp/decisions.md`)).toBeUndefined()
})

test('the resume file is never held for notes; other topic files are, once', async ($, on) => {
  const files = home()
  engine(on, files)
  await start($)
  await ask($, 'Update the status')
  // The resume file is not held: the topic's notes arrive on its result instead (as for any touched file), once.
  const st: any = await write($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, BLOCK('kingpin-mcp'))
  expect(st.deny).toBeUndefined()
  expect((st.context ?? []).join('\n')).toContain('## Start with Doorkeeper')
  expect(((await write($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')) as any).deny).toBeUndefined()
  // Another topic file, its notes not yet seen (a new conversation): held once, then the retry goes through.
  sid = 'sess-2'
  await ask($, 'Update the design')
  const held: any = await write($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v3')
  expect(String(held.deny)).toContain('## Start with Doorkeeper')
  expect(((await write($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v3')) as any).deny).toBeUndefined()
})

// 0.21.0: a topic folder holds the notes and work records, not what they describe, so a change inside it asks about no section.
test('stale notes: a change inside a topic folder asks nothing; a change outside it asks about the sections whose paths name it', async ($, on) => {
  const CTX = '# Context\n\n## Token store\n- Tokens live in Redis.\n\n## Token code\n<!-- paths: topics/kingpin-mcp/**, projects/kingpin/** -->\n- The token class is app/token.rb.\n'
  const files = home({ [`${ROOT}/topics/kingpin-mcp/context.md`]: CTX, [`${ROOT}/projects/kingpin/app/token.rb`]: 'code' })
  engine(on, files)
  await start($)
  await ask($, 'Write down where we are')
  await edit($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, BLOCK('kingpin-mcp'))
  await edit($, `${ROOT}/topics/kingpin-mcp/work/notes.md`, 'notes')
  expect(await done($)).not.toContain('sections describe')
  await ask($, 'Change the token code')
  await edit($, `${ROOT}/projects/kingpin/app/token.rb`, 'code v2')
  const r = await done($)
  expect(r).toContain('sections describe')
  expect(r).toContain('"Token code"')
  expect(r).not.toContain('"Token store"')
})

test('a designed change with nothing recorded: the nudge names the current topic\'s decisions file', async ($, on) => {
  const files = home()
  engine(on, files)
  await start($)
  await topic($, 'kingpin-mcp')
  await ask($, 'Redesign the architecture of the token store')
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')
  const r = await done($)
  expect(r).toContain('topics/kingpin-mcp/decisions.md')
  expect(r).not.toContain('.memory')
})
