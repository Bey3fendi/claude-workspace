import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HOME, PROJECT, defaultPathsFor, expandGlob, isResumeFile, labelOf, layoutOf, memoryKind, presetBlock, topicFile, topicOf } from '../../plugins/workspace-core/lib/layout.mjs'
import { MEMORY_RULES, NUDGE_TEXT, memoryRules, nudgeText, parseSections, sessionStartText, staleSections, staleText } from '../../plugins/workspace-core/lib/md-memory.mjs'
import { FIELDS, defectText, filesOf, formatText, matchTopic, resumeBlock, resumeDefects } from '../../plugins/workspace-core/lib/resume.mjs'
import { MAX_RECORDS, addRecord, compactRecord, emptyState, factsRecord, parseState, recent, recordLine, recordsSince, stateDir, stateText } from '../../plugins/workspace-core/lib/state.mjs'

test('layout: no memory key is the project layout; the home preset; overrides; bad values fall back', () => {
  assert.equal(layoutOf(''), PROJECT)
  assert.equal(layoutOf('{"workspaceVersion":"0.19.2"}'), PROJECT)
  assert.equal(layoutOf('not json'), PROJECT)
  const h = layoutOf({ memory: presetBlock('home') })
  assert.deepEqual({ ...h, context: [...h.context], decisions: [...h.decisions] }, { ...HOME, context: [...HOME.context], decisions: [...HOME.decisions] })
  const o = layoutOf({ memory: { layout: 'home', topics: 'work/', resume: 'README.md', context: ['../x.md', '/abs.md', 'work/*/facts.md'] } })
  assert.equal(o.topics, 'work'); assert.equal(o.resume, 'README.md'); assert.deepEqual([...o.context], ['work/*/facts.md'])
  assert.equal(o.session, null)
  const bad = layoutOf({ memory: { layout: 'home', topics: '../up', session: 42, decisions: [], resume: 'a/b.md' } })
  assert.equal(bad.topics, 'topics'); assert.equal(bad.session, null); assert.deepEqual([...bad.decisions], ['topics/*/decisions.md']); assert.equal(bad.resume, 'STATUS.md')
  assert.equal(layoutOf({ memory: { layout: 'project', topics: 'topics' } }).resume, 'STATUS.md', 'topics on a project layout get the default resume file')
  assert.equal(layoutOf({ memory: { layout: 'home', topics: null } }).resume, null)
  assert.equal(layoutOf({ memory: { layout: 'nope' } }).layout, 'project')
})

test('layout helpers: memory kind, topic, resume file, topic files, default paths, labels', () => {
  assert.equal(memoryKind(HOME, 'topics/a/decisions.md'), 'decisions')
  assert.equal(memoryKind(HOME, 'topics/a/context.md'), 'context')
  assert.equal(memoryKind(HOME, 'topics/a/b/decisions.md'), null)
  assert.equal(memoryKind(PROJECT, '.memory/context.md'), 'context')
  assert.equal(topicOf(HOME, 'topics/kingpin-mcp/specs/x.md'), 'kingpin-mcp')
  assert.equal(topicOf(HOME, 'topics/README.md'), null)
  assert.equal(topicOf(HOME, 'projects/kingpin/a.rb'), null)
  assert.equal(topicOf(PROJECT, 'topics/a/x.md'), null)
  assert.ok(isResumeFile(HOME, 'topics/a/STATUS.md')); assert.ok(!isResumeFile(HOME, 'topics/a/specs/STATUS.md'))
  assert.equal(topicFile(HOME, 'decisions', 'a'), 'topics/a/decisions.md')
  assert.equal(topicFile(PROJECT, 'decisions', 'a'), null)
  assert.equal(defaultPathsFor(HOME, 'topics/a/decisions.md'), 'topics/a/**')
  assert.equal(defaultPathsFor(PROJECT, '.memory/decisions.md'), null)
  assert.equal(labelOf(PROJECT, '.memory/context.md'), 'context.md')
  assert.equal(labelOf(HOME, 'topics/a/context.md'), 'topics/a/context.md')
})

test('expandGlob walks only the wildcard segments; files last, folders between; dot entries skipped', async () => {
  const tree = { '/r/topics': [{ name: 'a', kind: 'dir' }, { name: 'b', kind: 'dir' }, { name: '.hidden', kind: 'dir' }, { name: 'README.md', kind: 'file' }],
    '/r/topics/a': [{ name: 'decisions.md', kind: 'file' }], '/r/topics/b': [] }
  const list = async (d) => { if (!(d in tree)) throw new Error('ENOENT'); return tree[d] }
  // the last segment has no wildcard: every topic folder is a candidate; a missing file reads as empty later
  assert.deepEqual(await expandGlob('topics/*/decisions.md', list, '/r'), ['topics/a/decisions.md', 'topics/b/decisions.md'])
  assert.deepEqual(await expandGlob('topics/a/*.md', list, '/r'), ['topics/a/decisions.md'])
  assert.deepEqual(await expandGlob('nope/*/x.md', list, '/r'), [])
})

test('project layout: every model-facing text is 0.19.2\'s, string for string', () => {
  assert.equal(memoryRules(PROJECT), MEMORY_RULES)
  assert.equal(memoryRules(null), MEMORY_RULES)
  assert.equal(nudgeText(PROJECT), NUDGE_TEXT)
  assert.equal(sessionStartText('', { layout: PROJECT }), MEMORY_RULES)
  const ctx = '# C\n\n## Cart\n<!-- paths: src/cart.js -->\n- old\n'
  const stale = staleSections(ctx, ctx, ['src/cart.js'])
  assert.equal(staleText(stale, { layout: PROJECT }), staleText(stale))
  assert.match(staleText(stale), /these \.memory\/context\.md sections describe/)
  assert.match(staleText(stale), /to \.memory\/decisions\.md \(a "## " title/)
})

test('home layout texts: no session.md; topics, resume block and /topic named; nudge and stale ask name the topic files', () => {
  const r = memoryRules(HOME)
  assert.doesNotMatch(r, /session\.md is loaded/)
  for (const re of [/there is no session\.md/, /topics\/<topic>\//, /Resume here/, /\/topic <topic>/, /topics\/<topic>\/decisions\.md/, /writes no file here/]) assert.match(r, re)
  assert.equal(sessionStartText('ignored log', { layout: HOME, rules: false }).includes('ignored log'), true, 'the caller passes no log for the home layout')
  const n = nudgeText(HOME, { decisions: 'topics/a/decisions.md', context: 'topics/a/context.md' })
  assert.match(n, /topics\/a\/decisions\.md/); assert.doesNotMatch(n, /\.memory/)
  assert.match(nudgeText(HOME), /the decisions\.md of the topic this work belongs to/)
  const ctx = '# C\n\n## Flow\n- old fact\n'
  const stale = staleSections(ctx, ctx, ['topics/a/x.md'], 'topics/a/context.md', 'topics/a/**')
  assert.equal(stale.length, 1, 'an untagged section in a topic file covers the topic folder')
  const t = staleText(stale, { layout: HOME, decisions: 'topics/a/decisions.md' })
  assert.match(t, /"Flow" \(topics\/a\/context\.md; topics\/a\/\*\*\)/); assert.match(t, /to topics\/a\/decisions\.md/); assert.doesNotMatch(t, /\.memory/)
})

test('parseSections: default paths only for untagged sections; tagged ones keep theirs', () => {
  const text = '## A\n- x\n\n## B\n<!-- paths: projects/kingpin/** -->\n- y\n'
  assert.equal(parseSections(text, 'f').length, 0 + 1)
  const s = parseSections(text, 'topics/t/decisions.md', 'topics/t/**')
  assert.equal(s.length, 2)
  assert.ok(s[0].globs[0].test('topics/t/specs/a.md')); assert.ok(!s[0].globs[0].test('topics/u/a.md'))
  assert.ok(s[1].globs[0].test('projects/kingpin/app/x.rb')); assert.ok(!s[1].globs[0].test('topics/t/a.md'))
})

const BLOCK = `# s: status

## Resume here (as of 2026-12-18)
- Goal: ship it.
- Open question: "A or B?" Options: A) fast; B) safe
- Files: /home/u/a.md; topics/t/specs/b.md
- Verified: unit tests 12/12.
- Not verified: live run.
- Next: write the plan.
/topic t

## Log
- 2026-12-17: started
`

test('resume block: parsed fields, date, files, closing line; defects listed', () => {
  const b = resumeBlock(BLOCK)
  assert.equal(b.asOf, '2026-12-18')
  assert.deepEqual(Object.keys(b.fields), FIELDS)
  assert.deepEqual(filesOf(b), ['/home/u/a.md', 'topics/t/specs/b.md'])
  assert.equal(b.last, '/topic t')
  assert.ok(!b.text.includes('## Log'))
  assert.deepEqual(resumeDefects(b, 't'), [])
  assert.match(resumeDefects(b, 'other').join(), /not "\/topic other"/)
  assert.match(resumeDefects(b, 't', ['topics/t/specs/b.md']).join(), /do not exist: topics\/t\/specs\/b\.md/)
  const bad = resumeBlock('## Resume here\n- Goal: x\n- Files:\n')
  const d = resumeDefects(bad, 't').join(' | ')
  for (const re of [/no "\(as of/, /missing "Open question:"/, /"Files:" is empty/, /last line/]) assert.match(d, re)
  assert.equal(resumeBlock('# no block\n'), null)
  assert.deepEqual(resumeDefects(null, 't'), [])
  assert.deepEqual(filesOf(resumeBlock('## Resume here\n- Files: none\n')), [])
  assert.match(defectText('topics/t/STATUS.md', ['x']), /\/topic t/)
  assert.match(formatText('k'), /\/topic k$/)
})

test('topic matching: exact, then prefix, then substring; case ignored', () => {
  const ts = ['kingpin-mcp', 'snape-catalog', 'snape', 'defensx-home']
  assert.deepEqual(matchTopic('snape', ts), ['snape'])
  assert.deepEqual(matchTopic('KING', ts), ['kingpin-mcp'])
  assert.deepEqual(matchTopic('cat', ts), ['snape-catalog'])
  assert.deepEqual(matchTopic('sn', ts), ['snape-catalog', 'snape'])
  assert.deepEqual(matchTopic('', ts), [])
  assert.deepEqual(matchTopic('zzz', ts), [])
})

test('state: dir next to the event log; parse, records capped, facts and compact records, records since a date', () => {
  assert.match(stateDir({ home: '/h', root: '/h/DefensX' }), /^\/h\/\.local\/state\/claude-workspace\/state\/DefensX-[0-9a-f]{10}$/)
  assert.match(stateDir({ home: '/h', xdg: '/x', root: '/p' }), /^\/x\/claude-workspace\/state\//)
  assert.match(stateDir({ home: '/h', override: '/o', root: '/p' }), /^\/o\//)
  assert.deepEqual(parseState('garbage', '/p'), emptyState('/p'))
  assert.deepEqual(parseState('{"v":99}'), emptyState())
  let s = emptyState('/p')
  for (let i = 0; i < MAX_RECORDS + 5; i++) s = addRecord(s, { at: `2026-12-18 10:${String(i).padStart(2, '0')}`, topic: 't' })
  assert.equal(s.records.length, MAX_RECORDS)
  assert.deepEqual(parseState(stateText(s)), s)
  const f = factsRecord({ at: '2026-12-18 14:02', topic: 't', cls: 'feature', title: 'Add x', files: Array.from({ length: 25 }, (_, i) => `f${i}`), check: { cmd: 'npm test', exit: 0 }, added: { decisions: ['D1'] } })
  assert.equal(f.files.length, 20); assert.equal(f.more, 5); assert.equal(f.check, 'npm test: exit 0')
  assert.match(recordLine(f), /feature: Add x · changed f0, f1, f2, f3, f4, f5 and 19 more · check: npm test: exit 0 · recorded "D1"/)
  const c = compactRecord({ at: '2026-12-18 15:00', topic: 't', lastCommit: 'ab1 msg', porcelain: ' M a\n?? b\n' })
  assert.equal(c.dirty, 2); assert.match(recordLine(c), /compacted · last commit ab1 msg · 2 uncommitted/)
  const states = [{ records: [{ at: '2026-12-17 09:00', topic: 't' }, { at: '2026-12-18 09:00', topic: 't' }] }, { records: [{ at: '2026-12-18 11:00', topic: 't' }, { at: '2026-12-19 11:00', topic: 'u' }] }]
  assert.deepEqual(recordsSince(states, 't', '2026-12-18').map((r) => r.at), ['2026-12-18 11:00', '2026-12-18 09:00'])
  assert.equal(recordsSince(states, 't', null).length, 3)
  assert.ok(recent({ mtimeMs: Date.now() })); assert.ok(!recent({ mtimeMs: Date.now() - 31 * 86_400_000 })); assert.ok(recent({}))
})
