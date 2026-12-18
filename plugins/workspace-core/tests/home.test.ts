// Engine-level tests of the home memory layout (0.20.0, no model calls): `claude plugin test plugins/workspace-core`.
// No session.md; facts records go to the per-session state file; /topic; resume blocks; topic memory.
import { expect, test } from 'claude-code/testing'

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
function engine(on: any, files: Record<string, string>, env: Record<string, string> = {}) {
  status = ''; sid = 'sess-1'
  on('env.get', (_: any, e: any) => ({ value: { CW_PLAN_EXECUTION: '0', CW_GATES: '0', CW_STATE_DIR: STATE, HOME: '/home/u', ...env }[e.name] }))
  on('session.root', () => ({ value: ROOT }))
  on('session.id', () => ({ value: sid }))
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
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('skill.prompt', (_: any, e: any) => ({ text: `# Pick up a topic\n\nTopic: ${e.args ?? ''}\n` }))
  on('tool.call', (_: any, e: any) => {
    if (e.tool === 'Write' || e.tool === 'Edit') files[e.file_path] = e.content ?? e.new_string ?? ''
    return { result: { ok: true }, text: 'ok' }
  })
  on('classic.SessionStart', () => ({}))
  on('classic.PostToolUse', () => ({}))
  on('classic.PreCompact', () => ({}))
  on('classic.Stop', () => ({}))
}
const ask = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } })
const write = ($: any, file_path: string, content = 'x') => $.tool.call({ tool: 'Write', file_path, content } as any)
// An edit as Claude makes it: a first edit held for unseen notes is made again (the retry goes through).
const edit = async ($: any, file_path: string, content = 'x') => { const r: any = await write($, file_path, content); return r?.deny ? write($, file_path, content) : r }
const topic = async ($: any, args: string) => ((await $.skill.prompt({ skill: 'workspace-core:topic', args, text: '', frontmatter: {}, source: 'plugin', pluginName: 'workspace-core' })) as any).text as string
const stateOf = (files: Record<string, string>, id = 'sess-1') => JSON.parse(files[`${STATE}/${Object.keys(files).find((p) => p.startsWith(STATE + '/') && p.endsWith(`/${id}.json`))?.slice(STATE.length + 1)}`] ?? 'null')
const home = (extra: Record<string, string> = {}) => ({ [WS]: HOME_JSON, [`${ROOT}/topics/kingpin-mcp/STATUS.md`]: BLOCK('kingpin-mcp'), [`${ROOT}/topics/kingpin-mcp/specs/design.md`]: 'spec', [`${ROOT}/topics/kingpin-mcp/decisions.md`]: DEC, [`${ROOT}/topics/snape-catalog/STATUS.md`]: '# snape\n', ...extra })

test('session start: home rules, no session.md read or written; the project layout is untouched by them', async ($, on) => {
  const files = home({ [`${ROOT}/.memory/session.md`]: '## an old log that must not load' })
  engine(on, files)
  const r: any = await ($ as any).classic.SessionStart({ source: 'startup' })
  const text = (r.additionalContext ?? []).join('\n')
  expect(text).toContain('there is no session.md')
  expect(text).toContain('/topic <topic>')
  expect(text).not.toContain('an old log that must not load')
})

test('a request that changes files: the facts go to the state file, never to session.md or LOG.md', async ($, on) => {
  const files = home({ [`${ROOT}/LOG.md`]: '# LOG\n' })
  engine(on, files)
  await ($ as any).classic.SessionStart({ source: 'startup' })
  await ask($, 'Update the design spec for the token flow')
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'spec v2')
  await ($ as any).classic.Stop({ stop_hook_active: false })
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
  await ($ as any).classic.SessionStart({ source: 'startup' })
  // another session's state file, in the same state dir as this session's
  await ask($, 'Edit the design') // this session's record, so the state dir exists
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')
  await ($ as any).classic.Stop({ stop_hook_active: false })
  const dir = Object.keys(files).find((p) => p.endsWith('/sess-1.json'))!.replace(/\/sess-1\.json$/, '')
  files[`${dir}/sess-0.json`] = JSON.stringify({ v: 1, topic: 'kingpin-mcp', records: [
    { at: '2026-12-18 09:00', kind: 'request', topic: 'kingpin-mcp', class: 'feature', title: 'consent scope', files: ['topics/kingpin-mcp/specs/x.md'], check: null, recorded: { decisions: [], context: [] } },
    { at: '2026-12-10 09:00', kind: 'request', topic: 'kingpin-mcp', title: 'too old', files: [], check: null },
    { at: '2026-12-18 10:00', kind: 'request', topic: 'snape-catalog', title: 'other topic', files: [], check: null },
  ] })
  sid = 'sess-2'
  await ($ as any).classic.SessionStart({ source: 'clear' })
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
  await ($ as any).classic.SessionStart({ source: 'startup' })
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

test('after /compact the current topic\'s block and this conversation\'s records come back; /clear drops the topic', async ($, on) => {
  const files = home()
  engine(on, files)
  await ($ as any).classic.SessionStart({ source: 'startup' })
  await topic($, 'kingpin-mcp')
  await ask($, 'Edit the spec')
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v3')
  await ($ as any).classic.Stop({ stop_hook_active: false })
  await ($ as any).classic.PreCompact({ trigger: 'auto', custom_instructions: null })
  expect(stateOf(files).records.map((r: any) => r.kind)).toEqual(['request', 'compact'])
  expect(files[`${ROOT}/.memory/session.md`]).toBeUndefined()
  const r: any = await ($ as any).classic.SessionStart({ source: 'compact' })
  const text = (r.additionalContext ?? []).join('\n')
  expect(text).toContain('Current topic: kingpin-mcp')
  expect(text).toContain('## Resume here (as of 2026-12-18)')
  expect(text).toContain('Edit the spec')
  await ($ as any).classic.SessionStart({ source: 'clear' })
  expect(stateOf(files).topic).toBe(null)
})

test('a changed resume block with defects sends Claude back once, naming them; a complete one passes', async ($, on) => {
  const files = home()
  engine(on, files)
  await ($ as any).classic.SessionStart({ source: 'startup' })
  await ask($, 'Write the handoff')
  await write($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, '# k\n\n## Resume here\n- Goal: x\n- Files: /nope/a.md\n/topic kingpin-mcp\n')
  const r: any = await ($ as any).classic.Stop({ stop_hook_active: false })
  expect(String(r.block)).toContain('is not complete')
  expect(String(r.block)).toContain('no "(as of YYYY-MM-DD)"')
  expect(String(r.block)).toContain('missing "Open question:"')
  expect(String(r.block)).toContain('these files do not exist: /nope/a.md')
  const again: any = await ($ as any).classic.Stop({ stop_hook_active: true })
  expect(String(again?.block ?? '')).not.toContain('is not complete')

  await ask($, 'Write the handoff again')
  await write($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, BLOCK('kingpin-mcp'))
  const ok: any = await ($ as any).classic.Stop({ stop_hook_active: false })
  expect(String(ok?.block ?? '')).not.toContain('is not complete')
})

test('topic memory: an untagged section covers its topic folder; a tagged one loads for the repo it names', async ($, on) => {
  const files = home({ [`${ROOT}/projects/kingpin/app/token.rb`]: 'code' })
  engine(on, files)
  await ($ as any).classic.SessionStart({ source: 'startup' })
  await ask($, 'Look at the token code')
  const touch = (file_path: string) => ($ as any).classic.PostToolUse({ tool_name: 'Read', tool_input: { file_path }, tool_response: {} })
  const repo: any = await touch(`${ROOT}/projects/kingpin/app/token.rb`)
  const t1 = repo.additionalContext.join('\n')
  expect(t1).toContain('## Tenant check in the token')
  expect(t1).toContain('(topics/kingpin-mcp/decisions.md)')
  expect(t1).not.toContain('## Start with Doorkeeper')
  const spec: any = await touch(`${ROOT}/topics/kingpin-mcp/specs/design.md`)
  expect(spec.additionalContext.join('\n')).toContain('## Start with Doorkeeper')
  // the memory file itself never triggers notes
  await ($ as any).classic.SessionStart({ source: 'clear' })
  const self: any = await touch(`${ROOT}/topics/kingpin-mcp/decisions.md`)
  expect(self.additionalContext).toBeUndefined()
})

test('the resume file is never held for notes; other topic files are, once', async ($, on) => {
  const files = home()
  engine(on, files)
  await ($ as any).classic.SessionStart({ source: 'startup' })
  await ask($, 'Update the status')
  expect(((await write($, `${ROOT}/topics/kingpin-mcp/STATUS.md`, BLOCK('kingpin-mcp'))) as any).deny).toBeUndefined()
  const held: any = await write($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')
  expect(String(held.deny)).toContain('## Start with Doorkeeper')
  expect(((await write($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')) as any).deny).toBeUndefined()
})

test('a designed change with nothing recorded: the nudge names the current topic\'s decisions file', async ($, on) => {
  const files = home()
  engine(on, files)
  await ($ as any).classic.SessionStart({ source: 'startup' })
  await topic($, 'kingpin-mcp')
  await ask($, 'Redesign the architecture of the token store')
  await edit($, `${ROOT}/topics/kingpin-mcp/specs/design.md`, 'v2')
  const r: any = await ($ as any).classic.Stop({ stop_hook_active: false })
  expect(String(r.block)).toContain('topics/kingpin-mcp/decisions.md')
  expect(String(r.block)).not.toContain('.memory')
})
