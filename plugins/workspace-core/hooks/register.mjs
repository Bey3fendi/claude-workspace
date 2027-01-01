// workspace-core (Phase 2R): minimal usage evidence + Workspace Usage report.
//   - Records only the signals in plan §4.1 (skill loads/outcomes, injected-context markers,
//     request boundaries, model/effort per request, router view) to local JSONL.
//   - Adds one short system-prompt section asking for a "Workspace Usage" section on substantive tasks.
//   - Shows an engine-verified footer beneath the main-loop answer (turn.complete {text}); it is
//     never sent to the model. It compares the model's claims with observed skill events.
// Validator rules: literal event names, function-literal hooks, `$` spelled at each call site.
import { createSink, flush } from '../lib/sink.mjs'
import { errorRow, markerCounts, redact, short } from '../lib/events.mjs'
import { USAGE_INSTRUCTION, checksLine, createTracker, parseUsageSection } from '../lib/usage.mjs'
import { classify, contractText, isFollowUp, restoreText } from '../lib/contracts.mjs'
import { deniedSkills, trimListing } from '../lib/listing.mjs'
import { codeFile, decide, denyText, editTarget, gatedFile, statesRootCause } from '../lib/gates.mjs'
import { checksConfig, editCheckText, fillFile, outputTail, shouldStopCheck, stopBlockText } from '../lib/checks.mjs'
import { CLOSE_TEXT, CODE_CLASSES, activeLevel, hasClosingLine, promptLevel, reminderText } from '../lib/ponytail.mjs'
import { COMMANDS, ciText, explainText, startPrompt, topicText } from '../lib/commands.mjs'
import { contextTokens, decidePressure, hasExternalPressureHook, thresholdFrom } from '../lib/pressure.mjs'
import { executionNote } from '../lib/execution.mjs'
import { capRequest } from '../lib/subagent-cap.mjs'
import { checkCommand, safetyText } from '../lib/safety.mjs'
import { EXPLAIN_DIR, UNIT_RE, buildRecord, checkAfter, checkableEdit, citedPaths, exitFrom, feedbackText, isCommit, isVerification, newDecisions, nextUnitId, parseHunks, parseNumstat, parseTarget, recordText, validate, wordsFrom } from '../lib/explain.mjs'
import { OWNED, KARPATHY_HEADING, importsWorkspace } from '../lib/claude-md.mjs'
import { appendBlock, staleSections, staleText, autoBlock, changedFiles, checkLine, headingsOf, injectText, matchSections, nudgeText, porcelainMap, preEditText, requestTitle, shouldNudge, maxLinesFrom, maxCharsFrom, parseSections, relPath, sessionStartText, snapshotBlock, stampOf, trimSession } from '../lib/md-memory.mjs'
import { defaultPathsFor, expandGlob, isResumeFile, labelOf, layoutOf, memoryKind, topicFile, topicOf } from '../lib/layout.mjs'
import { MAX_FILES, addRecord, compactRecord, emptyState, factsRecord, parseState, recent, recordLine, recordsSince, stateDir, stateText } from '../lib/state.mjs'
import { defectText, filesOf, matchTopic, resumeBlock, resumeDefects } from '../lib/resume.mjs'
import { changedPaths, mayWrite, snapshotMap } from '../lib/bash-edits.mjs'

const sink = createSink()
const tracker = createTracker()
const st = { model: null, effort: null, skills: 0, requests: 0 }
// Phase 4: per-request state for the root-cause gate. Reset on each human prompt; text is the
// model's visible main-loop text in this request (kept in memory only, never written to disk).
// Context pressure: the main loop's latest request size (tokens), and a note pending for the footer.
let ctx = { tokens: 0, pending: null, noted: false } // noted: the note was given in this conversation (0.20.0: once only)
// md-memory: context/decisions section ids each agent has seen this session ('main' or the subagent's id;
// reset at every SessionStart). A subagent starts without the main loop's context, so it gets the notes again.
let mem = { injected: new Map() }
const seenBy = (agent) => { const k = agent ?? 'main'; if (!mem.injected.has(k)) mem.injected.set(k, new Set()); return mem.injected.get(k) }
const MEMORY_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const readText = async ($, p) => { try { return await $.fs.read(p) } catch { return '' } }
// Explain (lib/explain.mjs): facts for the next change record, kept in memory only. `since` is where the
// current unit's commands start; `attempts` counts validator runs per unit (feedback is given at most twice).
let ex = { commands: [], since: 0, lastEditAt: 0, requests: [], skills: [], attempts: new Map() }
const EXPLAIN_EXCLUDES = ['--', '.', `:(exclude)${EXPLAIN_DIR}`, ':(exclude).memory', ':(exclude).claude']
const SOURCE_EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
// Automatic memory, per request: files changed (project-relative), memory files Claude edited, where this request's
// commands start, the memory headings at its start, and whether it was logged / nudged already.
// Ponytail per request: reminded (the core rule was attached), edited (a source-code file was changed), closeAsked.
const freshPt = () => ({ reminded: false, edited: false, closeAsked: false })
const freshMem = (o = {}) => ({ edited: [], wrote: { session: false, decisions: false, context: false }, cmdStart: ex.commands.length, heads: { decisions: [], context: [] }, contextAt: null, staleAsked: false, resumeAsked: false, sessionAt: null, gitAt: null, title: '', logged: false, nudged: false, notes: null, ...o })
let req = { class: null, reason: null, text: '', last: '', denies: 0, released: false, gates: true, contracts: true, skills: [], mem: freshMem(), pt: freshPt() }
// Ponytail (lib/ponytail.mjs): its level as Ponytail's own mode file has it (0.20.1), or set by the user's
// /ponytail <level> or "stop ponytail". null = off or not installed.
let pt = { level: null, fileLevel: undefined } // fileLevel: what Ponytail's mode file said at the last read
// Conversation boundaries (0.20.1). An organization's security plugin may skip classic.SessionStart and
// session.compact, so a new conversation (start, /clear) is seen as a new session id, and a compaction as a new
// summary row in the conversation itself (docs/v0.20.1-org-policy-design.md §5.2). `handled` holds the summary rows
// already acted on; `interactive` says whether a queued prompt has a session to go to (false under `claude -p`).
let conv = { sid: undefined, handled: new Set(), interactive: false } // sid undefined: no boundary check yet
const SUMMARY_RE = /^This session is being continued from a previous conversation/
const COMPACT_CMD_RE = /<command-name>\/compact<\/command-name>/
// CW_OFF=1: workspace-core is inert for this session (demos, product runs): nothing is added to the conversation,
// nothing is held, the skill listing is not trimmed, no footer. The local event log still records (session.start
// carries off: true); the subagent cap stays. Read once per process.
let OFF = null
async function isOff($) {
  if (OFF === null) { try { OFF = (await $.env.get('CW_OFF')) === '1' } catch { OFF = false } }
  return OFF
}

// 1.0 M1 error policy (rule R4: fail open and loud). Every hook carries a `.catch` that records a `hook.error` row and
// returns `next(e)`: the engine's `next` there is replay-safe, so a failure before the hook's own `next()` runs the
// chain beneath once, and a failure after it returns what that call settled to (nothing runs twice). A part a hook
// guards itself (a try/catch around one feature) records the same row with `part`. The footer counts them.
// The engine asks one `.catch` per event for this module's hooks on it, so the three tool.call hooks record
// `tool.call` with the tool's name as the part.
const hookFailed = (hook, err, part) => { tracker.hookError(hook); return sink.record('hook.error', errorRow(hook, err, part)) }
// Test seam for the engine tests (tests/hook-errors.test.ts): CW_TEST_FAULT=<hook>:<before|after>[,...] (or *:<at>)
// throws in that hook before or after its `next()`. Read once per process; unset, it costs one env read.
let FAULT = null
async function fault($, hook, at) {
  if (FAULT === null) { try { FAULT = (await $.env.get('CW_TEST_FAULT')) ?? '' } catch { FAULT = '' } }
  if (FAULT && FAULT.split(',').some((f) => f === `${hook}:${at}` || f === `*:${at}`)) throw new Error(`injected fault (${hook}, ${at} next)`)
}
async function setupSink($) {
  sink.setup({
    home: await $.env.get('HOME'), xdg: await $.env.get('XDG_STATE_HOME'), override: await $.env.get('CW_EVENTS_DIR'),
    root: await $.session.root(), sid: await $.session.id(),
  })
}
// The check commands line (1.0 M1.5): shown under the footer once per session, and again only when the commands change.
let checksShown = null

// Ponytail's closing line, asked for once per request (classic.Stop), when the request changed source code and the
// answer has none. CW_PONYTAIL=0 turns the workspace's Ponytail driving off; CW_PONYTAIL_CLOSE=0 only this ask.
async function ponytailClose($, e) {
  const level = activeLevel(pt.level)
  if (!level || e?.stop_hook_active || !req.pt.edited || req.pt.closeAsked || hasClosingLine(req.last)) return null
  if ((await $.env.get('CW_PONYTAIL')) === '0' || (await $.env.get('CW_PONYTAIL_CLOSE')) === '0') return null
  req.pt.closeAsked = true
  tracker.ponytail({ asked: true })
  await flush(sink, sink.record('ponytail', { action: 'close-asked', level }), (p, b) => $.fs.write(p, b))
  return CLOSE_TEXT
}

// session.md caps: lines (CW_MEMORY_MAX_LINES, legacy MD_MEMORY_MAX_LINES) and characters (CW_MEMORY_MAX_CHARS).
async function sessionCaps($) {
  return [maxLinesFrom((await $.env.get('CW_MEMORY_MAX_LINES')) ?? (await $.env.get('MD_MEMORY_MAX_LINES'))), maxCharsFrom(await $.env.get('CW_MEMORY_MAX_CHARS'))]
}
// Memory layout (lib/layout.mjs, 0.20.0): from .claude/workspace.json, read once per project root and process.
let LAYOUT = { root: undefined, layout: null }
async function layoutFor($, root) {
  if (LAYOUT.root !== root || !LAYOUT.layout) LAYOUT = { root, layout: layoutOf(root ? await readText($, `${root}/.claude/workspace.json`) : '') }
  return LAYOUT.layout
}
// The context/decisions files of the layout, with their text: [{ rel, label, text }] per kind. Globs are expanded with
// $.fs.list (the project layout has none, so it reads the same two files as 0.19.2).
async function readNotes($, root, layout) {
  const out = { context: [], decisions: [] }
  for (const k of ['context', 'decisions']) {
    for (const g of layout[k]) {
      const rels = /[*?{]/.test(g) ? await expandGlob(g, (d) => $.fs.list(d), root) : [g]
      for (const rel of rels) if (!out[k].some((f) => f.rel === rel)) out[k].push({ rel, label: labelOf(layout, rel), text: await readText($, `${root}/${rel}`) })
    }
  }
  return out
}
// Cached per request; a write to a memory file drops the cache (memoryTrack, bashEdits).
async function notesFor($, root, layout) {
  req.mem.notes ??= await readNotes($, root, layout)
  return req.mem.notes
}
const sectionsOf = (notes, layout) => ['context', 'decisions'].flatMap((k) => notes[k].flatMap((f) => parseSections(f.text, f.label, defaultPathsFor(layout, f.rel))))
const headsOf = (files) => files.flatMap((f) => headingsOf(f.text).map((h) => `${f.rel}\u0000${h}`))
const newHeads = (before, files) => headsOf(files).filter((h) => !before.includes(h)).map((h) => h.split('\u0000')[1])

// Per-session state (lib/state.mjs, home layout): current topic and facts records, one file per session id.
let hs = { sid: null, dir: null, state: emptyState() }
async function stateFor($, root) {
  let sid = null
  try { sid = await $.session.id() } catch { sid = null }
  if (!sid || !root) return null
  if (hs.sid === sid && hs.dir) return hs.state
  const dir = stateDir({ home: await $.env.get('HOME'), xdg: await $.env.get('XDG_STATE_HOME'), override: await $.env.get('CW_STATE_DIR'), root })
  hs = { sid, dir, state: parseState(await readText($, `${dir}/${sid}.json`), root) }
  return hs.state
}
async function saveState($, s) {
  hs.state = s
  if (hs.dir && hs.sid) await $.fs.write(`${hs.dir}/${hs.sid}.json`, stateText(s))
}
// Home layout: the first edit under topics/<t>/ sets the conversation's topic when none is set yet.
async function inferTopic($, root, layout, rel) {
  if (!layout.topics || !rel) return
  const t = topicOf(layout, rel)
  if (!t) return
  const s = await stateFor($, root)
  if (!s || s.topic) return
  await saveState($, { ...s, topic: t })
  await flush(sink, sink.record('memory', { action: 'topic', via: 'edit' }), (p, b) => $.fs.write(p, b))
}
// A path relative to the root, .memory/ included (relPath leaves it out): which memory file a write touched.
const rootRel = (root, path) => { const r = String(root ?? '').replace(/\/+$/, ''); const f = String(path ?? '').replace(/\\/g, '/'); return r && f.startsWith(r + '/') ? f.slice(r.length + 1) : f.startsWith('/') ? null : f.replace(/^\.\//, '') }

const statusText = () =>
  `cw ${st.model ? st.model.replace(/^claude-/, '') : '?'}${st.effort ? `/${st.effort}` : ''} · skills ${st.skills} · req ${st.requests}`

// The commands /topic, /explain, /ci (0.20.1; skills with a skill.prompt hook until 0.20.0). Each returns
// { line, loaded, start }: the one line the person sees, what the model reads after the command's instructions,
// and whether the workspace then starts the model on it (§5.1).

// /ci: fixing a CI failure is a debugging request. A slash command skips prompt.submit's classifier, so the request
// starts here: the debug contract (systematic-debugging), Ponytail's rule when it is active, and the root-cause gate
// on source edits.
async function ciRun($) {
  const gates = (await $.env.get('CW_GATES')) !== '0'
  const contracts = (await $.env.get('CW_CONTRACTS')) !== '0'
  req = { class: 'debug', reason: 'ci', text: '', last: '', denies: 0, released: false, gates, contracts, skills: ['workspace-core:ci'], pt: freshPt(),
    // the memory snapshots prompt.submit took for this same prompt stay (the stale-notes check and the autolog compare against them)
    mem: freshMem({ cmdStart: req.mem.cmdStart, heads: req.mem.heads, contextAt: req.mem.contextAt, sessionAt: req.mem.sessionAt, gitAt: req.mem.gitAt, title: 'CI check and fix (/ci)' }) }
  const level = (await $.env.get('CW_PONYTAIL')) === '0' ? null : activeLevel(pt.level)
  const add = []
  if (contracts) add.push(contractText('debug', { ponytail: !!level, reason: 'ci' }))
  if (level) {
    add.push(reminderText(level))
    req.pt.reminded = true
    tracker.ponytail({ reminded: 'contract', level })
    await flush(sink, sink.record('ponytail', { action: 'remind', via: 'contract', level }), (p, b) => $.fs.write(p, b))
  }
  await flush(sink, sink.record('classify', { class: 'debug', reason: 'ci', contract: contracts }), (p, b) => $.fs.write(p, b))
  return { line: 'CI check started as a debugging request: the root-cause gate holds the first source edit until the cause is written.', loaded: add.join('\n\n'), start: true }
}

// /topic <t>: load a topic of the home layout by code: its resume block, its decision titles and the facts recorded
// since the block was written (from every session's state file), and make it the current topic.
async function topicRun($, args) {
  const none = (line) => ({ line, loaded: `[workspace: topic] ${line} Nothing was loaded.`, start: false })
  if ((await $.env.get('CW_MEMORY')) === '0') return none('Memory is turned off (CW_MEMORY=0), so /topic loads nothing.')
  const root = await $.session.root().catch(() => null)
  const layout = root ? await layoutFor($, root) : null
  if (!layout?.topics) return none('This project has no topics: its memory layout (.claude/workspace.json) has none.')
  const arg = String(args ?? '').trim()
  let entries = []
  try { entries = await $.fs.list(`${root}/${layout.topics}`) } catch { entries = [] }
  const topics = entries.filter((x) => x?.kind !== 'file' && x?.name && !x.name.startsWith('.')).map((x) => x.name).sort()
  const listing = async (names) => {
    const lines = []
    for (const t of names) {
      const b = resumeBlock(await readText($, `${root}/${layout.topics}/${t}/${layout.resume}`))
      lines.push(`- ${t}${b ? ` (resume block as of ${b.asOf ?? 'no date'})` : ' (no resume block)'}`)
    }
    return lines.join('\n')
  }
  const hits = arg ? matchTopic(arg, topics) : []
  if (hits.length !== 1) {
    await flush(sink, sink.record('memory', { action: 'topic', found: false, matches: hits.length }), (p, b) => $.fs.write(p, b))
    if (!topics.length) return none(`There are no topic folders in ${layout.topics}/ yet.`)
    const why = !arg ? 'No topic was named.' : hits.length ? `"${arg}" matches more than one topic.` : `No topic matches "${arg}".`
    const list = await listing(hits.length ? hits : topics)
    return { line: `${why} Topics:\n${list}\nRun /topic <name>.`, loaded: `[workspace: topic] ${why} Nothing was loaded. Topics:\n${list}`, start: false }
  }
  const t = hits[0]
  const rel = `${layout.topics}/${t}/${layout.resume}`
  const status = await readText($, `${root}/${rel}`)
  const block = resumeBlock(status)
  const decRel = topicFile(layout, 'decisions', t)
  const heads = decRel ? headingsOf(await readText($, `${root}/${decRel}`)).slice(-30) : []
  // Records of this topic from every session of this project, newer than the block (state files of the last 30 days).
  const st0 = await stateFor($, root)
  const states = []
  if (hs.dir) {
    let files = []
    try { files = (await $.fs.list(hs.dir)).filter((x) => x?.kind === 'file' && /\.json$/.test(x.name) && recent(x)) } catch { files = [] }
    files.sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0))
    for (const f of files.slice(0, MAX_FILES)) if (f.name !== `${hs.sid}.json`) states.push(parseState(await readText($, `${hs.dir}/${f.name}`)))
  }
  if (st0) states.push(st0)
  const recs = recordsSince(states, t, block?.asOf ?? null, 5)
  if (st0) await saveState($, { ...st0, topic: t })
  await flush(sink, sink.record('memory', { action: 'topic', found: true, block: !!block, decisions: heads.length, records: recs.length }), (p, b) => $.fs.write(p, b))
  const parts = [`[workspace: topic ${t}] Loaded by the workspace; "${t}" is now this conversation's topic.`]
  parts.push(block ? `Resume block (${rel}):\n\n${block.text}` : `${rel} has no "## Resume here" block. Its first lines:\n\n${status.split('\n').slice(0, 60).join('\n').trim() || '(empty or missing)'}`)
  parts.push(heads.length ? `Decision titles in ${decRel} (read a section only when it matters to the next step):\n${heads.map((h) => `- ${h}`).join('\n')}` : `No decisions recorded${decRel ? ` in ${decRel}` : ''}.`)
  parts.push(recs.length ? `Changes recorded since ${block?.asOf ?? 'the start'} (newest first; facts only, written by the workspace):\n${recs.map(recordLine).join('\n')}` : 'No changes recorded since the block was written.')
  const line = `Loaded topic ${t}: ${block ? `resume block as of ${block.asOf ?? 'no date'}` : 'no resume block (first lines of its status file)'}, ${heads.length} decision${heads.length === 1 ? '' : 's'}, ${recs.length} change${recs.length === 1 ? '' : 's'} since.`
  return { line, loaded: parts.join('\n\n'), start: true }
}

// /explain [target]: capture the change record by code; the model writes the explanation from it.
async function explainRun($, args) {
  const none = (line) => ({ line, loaded: `${line} Write no file.`, start: false })
  if ((await $.env.get('CW_EXPLAIN')) === '0') return none('Explain is turned off (CW_EXPLAIN=0).')
  const root = await $.session.root().catch(() => null)
  const target = parseTarget(`Target: ${String(args ?? '').trim()}`)
  if (!root || target?.invalid) return none(`Cannot explain ${target?.invalid ? `"${target.invalid}" (not a commit name)` : 'here (no project root)'}.`)
  const git = async (argv) => { try { const x = await $.process.run(['git', '-c', 'core.quotePath=false', ...argv], { cwd: root }); return x.exitCode === 0 ? x.stdout : null } catch { return null } }
  let base
  if (target) base = ['show', '--format=', '-M', target]
  else base = (await git(['rev-parse', '--verify', '-q', 'HEAD'])) !== null ? ['diff', '-M', 'HEAD'] : ['diff', '-M', '--cached']
  const numstat = await git([...base, '--numstat', ...EXPLAIN_EXCLUDES])
  if (numstat === null) return none(`git could not read ${target ?? 'the changes'}.`)
  const hunks = parseHunks(await git([...base, '-U0', ...EXPLAIN_EXCLUDES]))
  const diff = (await git([...base, '-U3', ...EXPLAIN_EXCLUDES])) ?? ''
  const decisions = newDecisions(await git([...base, '-U0', '--', '.memory/decisions.md']))
  const untracked = []
  if (!target) {
    const names = ((await git(['ls-files', '--others', '--exclude-standard', ...EXPLAIN_EXCLUDES])) ?? '').split('\n').filter(Boolean).slice(0, 50)
    for (const n of names) untracked.push({ path: n, lines: (await readText($, `${root}/${n}`)).split('\n').filter((l, i, a) => i < a.length - 1 || l).length })
  }
  let names = []
  try { names = (await $.fs.list(`${root}/${EXPLAIN_DIR}/records`)).map((x) => x.name) } catch {}
  const unit = nextUnitId(names)
  const rec = buildRecord({ unit, target, requests: ex.requests, numstat: parseNumstat(numstat), hunks, untracked, commands: ex.commands.slice(ex.since), lastEditAt: ex.lastEditAt, skills: ex.skills, decisions, closedAt: new Date().toISOString() })
  const rel = `${EXPLAIN_DIR}/records/${unit}.json`
  if (rec.files.length) {
    await $.fs.write(`${root}/${rel}`, JSON.stringify(rec, null, 2) + '\n')
    ex.since = ex.commands.length; ex.requests = []; ex.skills = []; ex.attempts.set(unit, 0)
    tracker.explain({ unit, files: rec.files.length })
  }
  await flush(sink, sink.record('explain', { action: 'record', unit: rec.files.length ? unit : null, target: rec.target, files: rec.files.length, commands: rec.commands.length, verified: rec.verifiedAfterLastEdit !== false }), (p, b) => $.fs.write(p, b))
  const line = rec.files.length ? `Change record ${unit}: ${rec.files.length} file${rec.files.length === 1 ? '' : 's'}${rec.target ? ` in ${rec.target}` : ''}.` : `No changes to explain${rec.target ? ` in ${rec.target}` : ''}.`
  return { line, loaded: recordText(rec, rel, diff).trim(), start: rec.files.length > 0 }
}

// One command run: the boundary context when due, the command's instructions, what it loaded; then start the model.
async function runCommand($, e, name) {
  if (await isOff($)) return { text: 'workspace-core is off in this session (CW_OFF=1).' }
  const b = await boundaries($, 40)
  await ponytailFromFile($)
  const lead = await boundaryContext($, b, { restoreContract: false })
  const out = name === 'topic' ? await topicRun($, e.args) : name === 'explain' ? await explainRun($, e.args) : await ciRun($)
  const text = { topic: topicText, explain: explainText, ci: ciText }[name]
  st.skills++
  tracker.skillPrompt(`workspace-core:${name}`)
  if (!req.skills.includes(`workspace-core:${name}`)) req.skills.push(`workspace-core:${name}`)
  if (name !== 'explain') ex.skills = [...ex.skills, `workspace-core:${name}`].slice(-30)
  await flush(sink, sink.record('command', { name, start: out.start }), (p, w) => $.fs.write(p, w))
  $.ui.status(statusText())
  if (out.start) startAfterCommand($, name, e.args)
  const tail = out.start && !conv.interactive ? ' Send a message to start.' : ''
  return { text: `${out.line}${tail}`, context: [...lead, `${text(e.args)}\n${out.loaded}`] }
}

// Explain: check a written explanation against its record (mechanical). Feedback rides on the tool result,
// at most twice per unit; nothing is ever blocked. Other source edits mark the time of the last edit.
// (Called from the root-cause gate's tool.call hook with the call's result.)
async function explainCheck($, e, r) {
  if (!SOURCE_EDIT_TOOLS.has(e.tool)) return r
  const path = e.file_path ?? e.notebook_path
  if (typeof path !== 'string' || r?.deny !== undefined || r?.isError === true) return r
  const m = UNIT_RE.exec(path)
  if (!m) { if (!/[\\/]\.(explain|memory|claude)[\\/]/.test(path)) ex.lastEditAt = Date.now(); return r }
  if ((await $.env.get('CW_EXPLAIN')) === '0') return r
  const root = await $.session.root().catch(() => null)
  const unit = m[1]
  let rec = null
  try { rec = JSON.parse(await $.fs.read(`${root}/${EXPLAIN_DIR}/records/${unit}.json`)) } catch { return r }
  const md = await readText($, path)
  const there = new Set()
  for (const p of citedPaths(md)) { try { if (await $.fs.exists(`${root}/${p}`)) there.add(p) } catch {} }
  const res = validate(md, rec, { maxWords: wordsFrom(await $.env.get('CW_EXPLAIN_WORDS')), exists: (p) => there.has(p) })
  const n = ex.attempts.get(unit) ?? 0
  ex.attempts.set(unit, n + 1)
  tracker.explain({ unit, passed: res.passed.length, total: res.passed.length + res.failed.length, failedRules: res.failed.map((f) => f.rule) })
  await flush(sink, sink.record('explain', { action: 'validate', unit, attempt: n + 1, passed: res.passed, failed: res.failed.map((f) => f.rule) }), (p, b) => $.fs.write(p, b))
  if (!res.failed.length || n >= 2) return r
  return { ...r, context: [...(r?.context ?? []), feedbackText(unit, res, n === 1)] }
}

// md-memory pre-edit hold: the first edit of a file whose context/decisions notes this agent has not seen is
// not applied; the notes come back as the reason and the retry goes through (CW_MEMORY_PREEDIT=0 turns it off).
// Reading the file first delivers the same notes without a hold (classic.PostToolUse below).
async function memoryHold($, e) {
  if (!SOURCE_EDIT_TOOLS.has(e.tool)) return null
  if ((await $.env.get('CW_MEMORY')) === '0' || (await $.env.get('CW_MEMORY_PREEDIT')) === '0') return null
  const root = await $.session.root().catch(() => null)
  const rel = relPath(root, e.file_path ?? e.notebook_path)
  if (!rel) return null
  const layout = await layoutFor($, root)
  // A memory file or a topic's resume file never holds an edit (its notes still arrive when it is read).
  if (memoryKind(layout, rel) || isResumeFile(layout, rel)) return null
  const all = sectionsOf(await notesFor($, root, layout), layout)
  const seen = seenBy(e.agentId)
  const hits = matchSections(all, rel, seen)
  if (!hits.length) return null
  for (const h of hits) seen.add(h.id)
  await flush(sink, sink.record('memory', { action: 'pre-edit', sections: hits.length, tool: e.tool, agentId: e.agentId ?? null }), (p, b) => $.fs.write(p, b))
  return { deny: preEditText(rel, hits) }
}

// `git status` for the automatic memory (null when git is unavailable: then only file-tool edits count).
async function gitStatus($, root) {
  try { const x = await $.process.run(['git', '-c', 'core.quotePath=false', 'status', '--porcelain', '-uall'], { cwd: root }); return x.exitCode === 0 ? x.stdout : null } catch { return null }
}

// Bash edits (lib/bash-edits.mjs): git status, then the blob hash of every dirty file (at most 500).
async function dirtySnapshot($, root) {
  const st = await gitStatus($, root)
  if (st === null) return null
  const entries = [...porcelainMap(st)].filter(([p]) => !/^\.(memory|explain|claude)\//.test(p))
  const live = entries.filter(([, line]) => !/^(D.|.D)/.test(line)).map(([p]) => p).slice(0, 500)
  let hashes = []
  if (live.length) {
    try { const h = await $.process.run(['git', 'hash-object', '--', ...live], { cwd: root }); if (h.exitCode === 0) hashes = h.stdout.trim().split('\n') } catch {}
  }
  return snapshotMap(entries, live, hashes)
}
async function bashEdits($, e, root, before) {
  const after = await dirtySnapshot($, root)
  if (!after) return
  const files = changedPaths(before, after)
  if (!files.length) return
  const layout = await layoutFor($, root)
  for (const rel of files) {
    const f = `${root}/${rel}`
    if (memoryKind(layout, rel)) req.mem.notes = null
    if (e.agentId === undefined) await inferTopic($, root, layout, rel)
    if (e.agentId === undefined && gatedFile(f)) { req.pt.edited = true; req.pt.bashEdit = true }
    if (checkableEdit(f)) req.codeEditAt = Date.now()
    if (!req.mem.edited.includes(rel)) req.mem.edited.push(rel)
    if (!pendingChecks.includes(rel)) pendingChecks.push(rel)
  }
  ex.lastEditAt = Date.now()
  await flush(sink, sink.record('bash-edit', { files: files.length, agentId: e.agentId ?? null }), (p, b) => $.fs.write(p, b))
}

// Opt-in check hooks (lib/checks.mjs): the commands from .claude/workspace.json, read once per process.
// CW_CHECKS=0 turns both off. A command runs with `sh -c` in the project root; $ calls do not count
// against the hook's 10 s budget, so a test suite may take up to the timeout.
let CHECKS = null
const pendingChecks = [] // files changed through Bash, edit-checked when that command's call returns (bashContext)
async function checksFor($, root) {
  let off = false
  try { off = (await $.env.get('CW_CHECKS')) === '0' } catch {}
  if (off || !root) return { stop: null, edit: null }
  CHECKS ??= checksConfig(await readText($, `${root}/.claude/workspace.json`))
  return CHECKS
}
async function runCheck($, root, cmd, timeoutMs) {
  try {
    const x = await $.process.run(['sh', '-c', cmd], { cwd: root, timeoutMs })
    return { exit: x.exitCode, tail: outputTail(x.stdout, x.stderr) }
  } catch (err) { return { exit: null, status: /time/i.test(String(err?.message ?? err)) ? 'timeout' : 'error' } }
}
// Stop check: once per unchecked code edit, when no passing check ran after it; a failure is the Stop hook's block.
async function stopCheck($, root) {
  const { stop } = await checksFor($, root)
  if (!shouldStopCheck({ cmd: stop, codeEditAt: req.codeEditAt, checkedAt: req.stopCheckAt ?? 0, blocks: req.stopBlocks ?? 0, commands: ex.commands })) return null
  req.stopCheckAt = Date.now()
  const x = await runCheck($, root, stop, 600_000)
  const info = x.exit === null ? { status: x.status } : x.exit === 0 ? { status: 'passed' } : { status: 'failed', exit: x.exit }
  tracker.stopCheck(info)
  await flush(sink, sink.record('stop-check', info), (p, b) => $.fs.write(p, b))
  if (x.exit === null) return null
  req.checkNoted = true // the footer reports the stop check instead of the "no test ran" note
  if (x.exit === 0) { ex.commands = [...ex.commands, { cmd: stop, exit: 0, at: Date.now(), agent: false }]; return null }
  req.stopBlocks = (req.stopBlocks ?? 0) + 1
  req.stopExit = x.exit
  return stopBlockText(stop, x.exit, x.tail)
}
// Edit check: after a code edit (Edit tools, or files a Bash command changed), run on each file (at most 5 per call).
async function editCheck($, files, agentId) {
  files = (files ?? []).filter((f) => typeof f === 'string' && f)
  if (!files.length) return []
  const root = await $.session.root().catch(() => null)
  const { edit } = await checksFor($, root)
  if (!edit || !root) return []
  const rels = [...new Set(files.map((f) => relPath(root, f)).filter((f) => f && codeFile(f) &&!/^\.(memory|explain|claude)\//.test(f)))].slice(0, 5)
  const cmds = edit.includes('{file}') ? rels.map((rel) => [rel, fillFile(edit, rel)]) : rels.length ? [[rels.join(', '), edit]] : []
  const out = []
  for (const [rel, cmd] of cmds) {
    const x = await runCheck($, root, cmd, 60_000)
    await flush(sink, sink.record('edit-check', { exit: x.exit, status: x.status ?? null, agentId: agentId ?? null }), (p, b) => $.fs.write(p, b))
    if (x.exit) out.push(editCheckText(cmd, rel, x.exit, outputTail(x.tail, '', 30, 3000)))
  }
  return out
}

// Automatic memory: note which files this request changed and which memory files Claude wrote itself.
async function memoryTrack($, e, r) {
  if (!SOURCE_EDIT_TOOLS.has(e.tool) || r?.deny !== undefined || r?.isError === true) return
  const path = String(e.file_path ?? e.notebook_path ?? '').replace(/\\/g, '/')
  const root = await $.session.root().catch(() => null)
  const layout = await layoutFor($, root)
  const any = rootRel(root, path)
  if (layout.session && (path.endsWith(`/${layout.session}`) || path === layout.session)) req.mem.wrote.session = true
  const kind = memoryKind(layout, any)
  if (kind) { req.mem.wrote[kind] = true; req.mem.notes = null }
  const rel = relPath(root, path)
  if (rel && !/^\.(explain|claude)\//.test(rel) && !req.mem.edited.includes(rel)) req.mem.edited.push(rel)
  if (e.agentId === undefined) await inferTopic($, root, layout, rel)
}

// Automatic memory at the end of a request (classic.Stop): first, once, the decisions nudge for a designed change
// (returned as the Stop hook's block, so Claude continues); then, once, the workspace's own session.md block
// when files changed and Claude wrote none. CW_MEMORY_NUDGE=0 / CW_MEMORY_AUTOLOG=0 turn each off.
async function memoryEnd($, e, root) {
  const m = req.mem
  if (m.logged) return null
  const files = m.gitAt === null ? m.edited : changedFiles(m.edited, m.gitAt, await gitStatus($, root))
  if (!files.length) return null
  const layout = await layoutFor($, root)
  const wroteSession = !!layout.session && (m.wrote.session || (m.sessionAt !== null && (await readText($, `${root}/${layout.session}`)) !== m.sessionAt))
  const now = await readNotes($, root, layout)
  const added = { decisions: newHeads(m.heads.decisions, now.decisions), context: newHeads(m.heads.context, now.context) }
  const designed = req.skills.some((s) => /(^|:)(brainstorming|writing-plans)$/.test(s))
  const recorded = m.wrote.decisions || m.wrote.context || added.decisions.length > 0 || added.context.length > 0
  const state = layout.topics ? await stateFor($, root) : null
  const topic = state?.topic ?? null
  // Home layout: a resume block this request changed is checked (date, fields, closing line, paths). One ask per request,
  // before the nudge and the stale-notes ask (a fresh session resumes from the block alone).
  if (layout.topics && !m.resumeAsked) {
    for (const rel of files.filter((f) => isResumeFile(layout, f))) {
      const block = resumeBlock(await readText($, `${root}/${rel}`))
      if (!block) continue
      const missing = []
      const home = await $.env.get('HOME')
      for (const f of filesOf(block).slice(0, 20)) {
        const abs = f.startsWith('/') ? f : f.startsWith('~/') && home ? `${home}/${f.slice(2)}` : `${root}/${f}`
        let there = false
        try { there = await $.fs.exists(abs) } catch { there = false }
        if (!there) missing.push(f)
      }
      const defects = resumeDefects(block, topicOf(layout, rel), missing)
      if (!defects.length) continue
      m.resumeAsked = true
      await flush(sink, sink.record('memory', { action: 'resume-ask', defects: defects.length }), (p, b) => $.fs.write(p, b))
      return defectText(rel, defects)
    }
  }
  const own = { decisions: topicFile(layout, 'decisions', topic), context: topicFile(layout, 'context', topic) }
  if (!e?.stop_hook_active && (await $.env.get('CW_MEMORY_NUDGE')) !== '0' && shouldNudge({ cls: req.class, edited: true, designed, recorded, nudged: m.nudged })) {
    m.nudged = true
    await flush(sink, sink.record('memory', { action: 'nudge', class: req.class }), (p, b) => $.fs.write(p, b))
    return nudgeText(layout, own)
  }
  // Stale notes: once per request, not after the design nudge (that one already asked for the notes). CW_MEMORY_STALE=0 turns it off.
  if (!m.nudged && !m.staleAsked && m.contextAt !== null && (await $.env.get('CW_MEMORY_STALE')) !== '0') {
    const described = files.filter((f) => !topicOf(layout, f)) // a topic folder holds the notes themselves, not what they describe
    const stale = now.context.flatMap((f) => staleSections(m.contextAt.find((x) => x.rel === f.rel)?.text ?? '', f.text, described, f.label, defaultPathsFor(layout, f.rel)))
    if (stale.length) {
      m.staleAsked = true
      await flush(sink, sink.record('memory', { action: 'stale-ask', sections: stale.length }), (p, b) => $.fs.write(p, b))
      return staleText(stale, { layout, decisions: own.decisions })
    }
  }
  m.logged = true
  if (wroteSession || (await $.env.get('CW_MEMORY_AUTOLOG')) === '0') return null
  const lastEdit = ex.lastEditAt
  const check = [...ex.commands.slice(m.cmdStart)].reverse().find((c) => isVerification(checkLine(c.cmd)) && !/\.memory\//.test(checkLine(c.cmd)) && (!lastEdit || c.at > lastEdit)) ?? null
  const facts = { stamp: stampOf(), cls: req.class, title: m.title, files, check: check && { cmd: redact(checkLine(check.cmd)), exit: check.exit }, added }
  if (!layout.session) {
    // No session.md (home layout): the facts go to this session's state file, never into the project (D2).
    if (!state) return null
    await saveState($, addRecord(state, factsRecord({ at: facts.stamp, topic, cls: facts.cls, title: facts.title, files, check: facts.check, added })))
    await flush(sink, sink.record('memory', { action: 'record', files: files.length, checked: !!check, recorded: added.decisions.length + added.context.length }), (p2, b) => $.fs.write(p2, b))
    return null
  }
  const block = autoBlock(facts)
  const p = `${root}/${layout.session}`
  await $.fs.write(p, appendBlock(await readText($, p), block))
  await flush(sink, sink.record('memory', { action: 'autolog', files: files.length, checked: !!check, recorded: added.decisions.length + added.context.length }), (p2, b) => $.fs.write(p2, b))
  return null
}

// ---- 0.20.1: channels an organization's security plugin lets through (docs/v0.20.1-org-policy-design.md) ----

// Conversation boundaries (§5.2), checked at each human prompt, each main-loop tool call and each command: a new
// session id is a new conversation (`startup` the first time in this process, then `clear`); a summary row not seen
// before is a compaction. A summary present at a process's first check (`claude --resume` of a compacted session)
// is noted, not acted on. The summary is not among the newest rows: a compaction keeps recent messages after it (126
// were seen), so the search goes BOUNDARY_ROWS back. `last`: how many of the newest rows to give back in `rows`.
const BOUNDARY_ROWS = 400
async function boundaries($, last) {
  let sid = null
  try { sid = await $.session.id() } catch { sid = null }
  const out = { start: null, compacted: false, manual: false, rows: [] }
  if (sid !== conv.sid) { out.start = conv.sid === undefined ? 'startup' : 'clear'; conv.sid = sid }
  let rows = []
  try { const m = await $.session.messages({ last: BOUNDARY_ROWS }); rows = Array.isArray(m) ? m : [] } catch { rows = [] }
  out.rows = rows.slice(-last)
  for (const [i, s] of rows.entries()) {
    if (s?.role !== 'user' || !SUMMARY_RE.test(String(s.text ?? ''))) continue
    const id = s.uuid ?? String(s.text).slice(0, 300)
    if (conv.handled.has(id)) continue
    conv.handled.add(id)
    if (!out.start) {
      out.compacted = true
      // /compact's own row is next to its summary row (after it in a real transcript); one left from an earlier
      // /compact further back does not make a later automatic compaction manual.
      const cmd = (x) => x?.role === 'user' && COMPACT_CMD_RE.test(String(x?.text ?? ''))
      out.manual = cmd(rows[i - 1]) || rows.slice(i + 1, i + 4).some(cmd)
    }
  }
  return out
}

// What classic.SessionStart did until 0.20.0, for the main conversation, at a boundary: the plan-execution note, the
// CLAUDE.md record, the memory rules and session.md, the usage-report rule (once a system-prompt section), and after a
// compaction the topic's resume block, the mechanical snapshot (automatic compactions) and, when `restoreContract`,
// the active request's contract. Returns the texts to add as context.
async function boundaryContext($, b, { restoreContract }) {
  if (!b.start && !b.compacted) return []
  const source = b.start ?? 'compact'
  ctx.tokens = 0; ctx.pending = null; ctx.noted = false
  if (source !== 'startup') {
    tracker.contextReset()
    await flush(sink, sink.record('context.reset', { source }), (p, w) => $.fs.write(p, w))
  }
  const add = []
  const exec = executionNote({ disabled: (await $.env.get('CW_PLAN_EXECUTION')) === '0' })
  if (exec) add.push(exec)
  const root = await $.session.root().catch(() => null)
  let viaClaudeMd = false
  if (root) {
    viaClaudeMd = importsWorkspace(await readText($, `${root}/CLAUDE.md`)) || importsWorkspace(await readText($, `${root}/CLAUDE.local.md`))
    const karpathy = viaClaudeMd && (await readText($, `${root}/${OWNED}`)).includes(KARPATHY_HEADING)
    if (karpathy) tracker.injection({ claudeMd: 1 })
    if (source === 'startup') await flush(sink, sink.record('claude-md', { imported: viaClaudeMd, karpathy }), (p, w) => $.fs.write(p, w))
  }
  if ((await $.env.get('CW_MEMORY')) !== '0') {
    mem.injected = new Map()
    if (req.mem) req.mem.notes = null
    const layout = root ? await layoutFor($, root) : null
    const text = root ? sessionStartText(layout.session ? await readText($, `${root}/${layout.session}`) : '', { rules: !viaClaudeMd, layout }) : null
    if (text) {
      add.push(text)
      await flush(sink, sink.record('memory', { action: 'session-start', source, len: text.length }), (p, w) => $.fs.write(p, w))
    }
    if (root && b.compacted && !b.manual) await compactSnapshot($, root, layout)
    // Home layout: after a compaction the current topic's resume block and this conversation's records since it come back.
    if (root && layout.topics) {
      const st0 = await stateFor($, root)
      if (st0?.topic && b.compacted) {
        const t = st0.topic
        const rel = `${layout.topics}/${t}/${layout.resume}`
        const block = resumeBlock(await readText($, `${root}/${rel}`))
        const recs = recordsSince([st0], t, block?.asOf ?? null, 8)
        const parts = [`[md-memory] Current topic: ${t}. Its resume block (${rel}), as it is on disk now:`, block ? block.text : '(no "## Resume here" block yet)']
        if (recs.length) parts.push(`Changes recorded in this conversation${block?.asOf ? ` since ${block.asOf}` : ''} (newest first):\n${recs.map(recordLine).join('\n')}`)
        const restore = parts.join('\n\n')
        add.push(restore)
        await flush(sink, sink.record('memory', { action: 'topic-restore', len: restore.length, records: recs.length }), (p, w) => $.fs.write(p, w))
      }
    }
  }
  if (b.compacted && restoreContract && req.contracts && req.class) {
    const text = restoreText(req.class, { invoked: req.skills, rootCauseStated: req.class === 'debug' && statesRootCause(req.text), ponytail: !!activeLevel(pt.level) && (await $.env.get('CW_PONYTAIL')) !== '0', reason: req.reason })
    if (text) {
      add.push(text)
      await flush(sink, sink.record('compact.restore', { class: req.class, len: text.length, invoked: req.skills.length }), (p, w) => $.fs.write(p, w))
    }
  }
  add.push(USAGE_INSTRUCTION)
  // Injected-context evidence (once session.append): this text, and the other plugins' text in the newest rows.
  const markers = markerCounts([...add, ...b.rows.map((x) => String(x?.text ?? ''))].join('\n'))
  if (Object.keys(markers).length) {
    tracker.injection(markers)
    await flush(sink, sink.record('injection', { hookEvent: `boundary:${source}`, len: add.join('\n').length, markers }), (p, w) => $.fs.write(p, w))
  }
  return add
}

// The mechanical snapshot an automatic compaction leaves (classic.PreCompact until 0.20.0), written when the compaction
// is seen. Nothing edits files between the compaction and that moment, so it holds the same facts.
async function compactSnapshot($, root, layout) {
  const git = async (argv) => { try { const x = await $.process.run(['git', ...argv], { cwd: root }); return x.exitCode === 0 ? x.stdout.trim() : '' } catch { return '' } }
  if (!layout.session) {
    const st0 = await stateFor($, root)
    if (!st0) return
    await saveState($, addRecord(st0, compactRecord({ at: stampOf(), topic: st0.topic, lastCommit: await git(['log', '-1', '--format=%h %s']), porcelain: await git(['status', '--porcelain']) })))
    await flush(sink, sink.record('memory', { action: 'snapshot', to: 'state' }), (p, w) => $.fs.write(p, w))
    return
  }
  const block = snapshotBlock({ stamp: stampOf(), trigger: 'auto', lastCommit: await git(['log', '-1', '--format=%h %s']), porcelain: await git(['status', '--porcelain']) })
  const [max, chars] = await sessionCaps($)
  await $.fs.write(`${root}/${layout.session}`, trimSession(appendBlock(await readText($, `${root}/${layout.session}`), block), max, chars))
  await flush(sink, sink.record('memory', { action: 'snapshot' }), (p, w) => $.fs.write(p, w))
}

// Ponytail's level from its own mode file (§5.5): <config>/ponytail-modes/<sha256(project dir)>, as Ponytail's
// readMode() reads it; no file is off. Replaces reading its injected text (session.append, 0.20.0).
async function ponytailFromFile($) {
  try {
    const root = await $.session.root().catch(() => null)
    if (!root) return
    const dir = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${(await $.env.get('HOME')) ?? ''}/.claude`
    const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(root)))].map((x) => x.toString(16).padStart(2, '0')).join('')
    const level = activeLevel((await readText($, `${dir}/ponytail-modes/${key}`)).trim().toLowerCase())
    // Only a change of the file moves the level: a level the person set by prompt ("stop ponytail") holds until
    // Ponytail writes its file again, even where Ponytail's own hook does not run.
    if (level === pt.fileLevel) { if (activeLevel(pt.level)) tracker.injection({ ponytail: 1 }); return }
    pt.fileLevel = level
    if (level !== pt.level) {
      pt.level = level
      if (level) await flush(sink, sink.record('ponytail', { action: 'level', level }), (p, w) => $.fs.write(p, w))
    }
    if (level) tracker.injection({ ponytail: 1 })
  } catch (err) { await flush(sink, hookFailed('prompt.submit', err, 'ponytail-level'), (p, w) => $.fs.write(p, w)) }
}

// What classic.PostToolUse added beside a tool result until 0.20.0 (§4): Ponytail's rule at the request's first source
// edit, the edit check, and the memory sections for the touched file. `e` is the tool.call input. Bash results go
// through bashContext, after its edits are known.
async function toolContext($, e, r) {
  if (r?.deny !== undefined) return []
  const add = []
  const path = e.file_path ?? e.notebook_path
  const sourceEdit = SOURCE_EDIT_TOOLS.has(e.tool) && gatedFile(path) && r?.isError !== true
  add.push(...(await ponytailReminder($, e, sourceEdit)))
  if (SOURCE_EDIT_TOOLS.has(e.tool) && r?.isError !== true) add.push(...(await editCheck($, [path], e.agentId)))
  if (MEMORY_TOOLS.has(e.tool) && r?.isError !== true && (await $.env.get('CW_MEMORY')) !== '0') {
    const root = await $.session.root().catch(() => null)
    const rel = relPath(root, path)
    const layout = rel ? await layoutFor($, root) : null
    if (rel && !memoryKind(layout, rel)) {
      const all = sectionsOf(await notesFor($, root, layout), layout)
      const seen = seenBy(e.agentId)
      const hits = matchSections(all, rel, seen)
      if (hits.length) {
        for (const h of hits) seen.add(h.id)
        await flush(sink, sink.record('memory', { action: 'inject', sections: hits.length, agentId: e.agentId ?? null }), (p, w) => $.fs.write(p, w))
        add.push(injectText(rel, hits))
      }
    }
  }
  return add
}
// The Bash share of it: files a command changed count as edits (bashEdits ran first).
async function bashContext($, e) {
  const add = [...(await ponytailReminder($, e, !!req.pt.bashEdit))]
  if (pendingChecks.length) add.push(...(await editCheck($, pendingChecks.splice(0), e.agentId)))
  return add
}
// Ponytail's core rule for a request with no code contract: once, after its first source edit in the main loop.
async function ponytailReminder($, e, sourceEdit) {
  const level = activeLevel(pt.level)
  if (!level || e.agentId !== undefined || req.pt.reminded || !sourceEdit || (await $.env.get('CW_PONYTAIL')) === '0') return []
  req.pt.reminded = true
  tracker.ponytail({ reminded: 'edit', level })
  await flush(sink, sink.record('ponytail', { action: 'remind', via: 'edit', level }), (p, w) => $.fs.write(p, w))
  return [reminderText(level)]
}

// What classic.Stop did until 0.20.0 (§5.4), at turn.complete of a main-loop answer: the stop check, then the memory end
// (autolog, resume-block check, nudge, stale notes) or Ponytail's closing ask, then the session.md trim. Returns the text
// that Stop sent Claude back with, or null. `followUp`: this turn answered the workspace's own follow-up (Stop's
// stop_hook_active).
async function endOfRequest($, followUp) {
  const root = await $.session.root().catch(() => null)
  const e = { stop_hook_active: followUp }
  let failed = null
  if (root) { try { failed = await stopCheck($, root) } catch (err) { failed = null; await flush(sink, hookFailed('turn.complete', err, 'stop-check'), (p, w) => $.fs.write(p, w)) } }
  if (failed) return failed
  if ((await $.env.get('CW_MEMORY')) === '0') return ponytailClose($, e).catch(async (err) => { await flush(sink, hookFailed('turn.complete', err, 'ponytail-close'), (p, w) => $.fs.write(p, w)); return null })
  if (!root) return null
  const layout = await layoutFor($, root)
  let nudge = null
  try { nudge = await memoryEnd($, e, root) } catch (err) { nudge = null; await flush(sink, hookFailed('turn.complete', err, 'memory-end'), (p, w) => $.fs.write(p, w)) }
  if (nudge) return nudge
  let ask = null
  try { ask = await ponytailClose($, e) } catch (err) { ask = null; await flush(sink, hookFailed('turn.complete', err, 'ponytail-close'), (p, w) => $.fs.write(p, w)) }
  if (layout.session) {
    const p = `${root}/${layout.session}`
    const text = await readText($, p)
    const [max, chars] = await sessionCaps($)
    const out = trimSession(text, max, chars)
    if (text && out !== text) {
      await $.fs.write(p, out)
      await flush(sink, sink.record('memory', { action: 'trim' }), (p2, w) => $.fs.write(p2, w))
    }
  }
  return ask
}

// A follow-up the workspace sends after an answer (Stop's block until 0.20.0): queued as a prompt the transcript
// names the plugin for. Where nothing can be queued (`claude -p`), the text is returned for the footer instead.
async function queueFollowUp($, text) {
  try {
    await $.prompt.submit({ text })
    req.followQueued = true
    await flush(sink, sink.record('follow-up', { queued: true, len: text.length }), (p, w) => $.fs.write(p, w))
    return null
  } catch {
    await flush(sink, sink.record('follow-up', { queued: false, len: text.length }), (p, w) => $.fs.write(p, w))
    return `[workspace] ${text}`
  }
}

// After a command's answer, queue the prompt that starts the model on it (interactive sessions; §5.1). A plugin's
// prompt cannot be submitted from inside command.run (it would wait on the turn that hook holds), hence the timer.
function startAfterCommand($, name, args) {
  if (!conv.interactive) return
  $.clock.after(300, async () => {
    try { await $.prompt.submit({ text: startPrompt(name, args) }) }
    catch (err) { await flush(sink, hookFailed('command.run', err, `start ${name}`), (p, w) => $.fs.write(p, w)) }
  })
}

export const register = (on) => {
  on('session.start', async ($, e, next) => {
    await fault($, 'session.start', 'before')
    const r = await next(e)
    await fault($, 'session.start', 'after')
    try {
      await setupSink($)
      const model = await $.session.model().catch(() => null)
      const w = sink.record('session.start', { cwd: e.cwd, root: sink.state.root, surface: e.surface ?? null, interactive: !!e.isInteractive, model, ...((await isOff($)) ? { off: true } : {}) })
      await flush(sink, w, (p, b) => $.fs.write(p, b))
      $.ui.status(statusText())
    } catch (err) { sink.fail(); await flush(sink, hookFailed('session.start', err, 'setup'), (p, b) => $.fs.write(p, b)) }
    conv.interactive = !!e.isInteractive
    // /topic, /explain, /ci (lib/commands.mjs). A name the engine refuses is recorded, so doctor's hook-errors shows it.
    try { await $.command.register({ name: 'topic', description: COMMANDS.topic.description, argumentHint: COMMANDS.topic.argumentHint }) }
    catch (err) { await flush(sink, hookFailed('session.start', err, 'command topic'), (p, b) => $.fs.write(p, b)) }
    try { await $.command.register({ name: 'explain', description: COMMANDS.explain.description, argumentHint: COMMANDS.explain.argumentHint }) }
    catch (err) { await flush(sink, hookFailed('session.start', err, 'command explain'), (p, b) => $.fs.write(p, b)) }
    try { await $.command.register({ name: 'ci', description: COMMANDS.ci.description, argumentHint: COMMANDS.ci.argumentHint }) }
    catch (err) { await flush(sink, hookFailed('session.start', err, 'command ci'), (p, b) => $.fs.write(p, b)) }
    return r
  }).catch(async ($, e, next) => {
    if (!sink.state.dir) { try { await setupSink($) } catch {} }
    await flush(sink, hookFailed('session.start', next.error), (p, b) => $.fs.write(p, b))
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await fault($, 'session.end', 'before')
    await flush(sink, sink.record('session.end', { reason: e.reason ?? null }), (p, b) => $.fs.write(p, b))
    const r = await next(e)
    await fault($, 'session.end', 'after')
    return r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('session.end', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

  // Phase 3 (advise): classify the user's prompt locally and attach a short workflow contract as
  // model-only context. Only the class is recorded, never the prompt text.
  on('prompt.submit', async ($, e, next) => {
    await fault($, 'prompt.submit', 'before')
    const human = !e.command && !e.isMeta && ['composer', 'bridge', 'sdk'].includes(e.origin?.kind)
    if (!human || (await isOff($))) { const r0 = await next(e); await fault($, 'prompt.submit', 'after'); return r0 }
    // 0.20.1: a new conversation or a compaction since the last check (§5.2); Ponytail's level from its mode file.
    const bnd = await boundaries($, 40)
    await ponytailFromFile($)
    const switched = promptLevel(e.text)
    if (switched) pt.level = switched
    ex.requests = [...ex.requests, short(e.text ?? '', 300)].slice(-10)
    const contracts = (await $.env.get('CW_CONTRACTS')) !== '0'
    const gates = (await $.env.get('CW_GATES')) !== '0'
    let c = classify(e.text)
    // A short confirmation ("yes lets do all three") continues the previous request: it inherits a code-changing class,
    // the skills already loaded, and a debug request's stated root cause (so the gate does not ask for it twice).
    const prev = req
    const followUp = !c.class && c.reason !== 'empty-or-command' && CODE_CLASSES.has(prev?.class) && isFollowUp(e.text) && (await $.env.get('CW_FOLLOW_UP')) !== '0'
    if (followUp) c = { class: prev.class, reason: 'follow-up' }
    const carried = followUp && prev.class === 'debug' && (prev.released || statesRootCause(prev.text))
    req = { class: c.class, reason: c.reason, text: '', last: '', denies: 0, released: carried, gates, contracts, skills: followUp ? [...prev.skills] : [], mem: freshMem({ title: requestTitle(e.text, redact) }), pt: freshPt() }
    const level = (await $.env.get('CW_PONYTAIL')) === '0' ? null : activeLevel(pt.level)
    // The boundary context first: its snapshot of an automatic compaction lands before this request's memory snapshots.
    // No contract restore here: this prompt gets its own contract (a follow-up's restores it).
    const lead = await boundaryContext($, bnd, { restoreContract: false })
    if ((await $.env.get('CW_MEMORY')) !== '0') {
      const root = await $.session.root().catch(() => null)
      if (root) {
        const layout = await layoutFor($, root)
        const notes = await notesFor($, root, layout)
        req.mem.contextAt = notes.context.map((f) => ({ rel: f.rel, text: f.text }))
        req.mem.heads = { decisions: headsOf(notes.decisions), context: headsOf(notes.context) }
        // Snapshots, so changes made through Bash count too (Claude often appends to .memory/ with `cat >>`).
        req.mem.sessionAt = layout.session ? await readText($, `${root}/${layout.session}`) : null
        req.mem.gitAt = await gitStatus($, root)
      }
    }
    const add = [...lead]
    if (contracts) {
      const text = !c.class ? null
        : followUp ? restoreText(c.class, { invoked: req.skills, rootCauseStated: carried, ponytail: !!level, reason: c.reason, followUp: true })
        : contractText(c.class, { ponytail: !!level, reason: c.reason })
      await flush(sink, sink.record('classify', { class: c.class, reason: c.reason, contract: !!text }), (p, b) => $.fs.write(p, b))
      if (text) add.push(text)
    }
    // Ponytail's core rule rides with the contract of a request that changes code (other requests: at the first source edit).
    if (level && CODE_CLASSES.has(c.class)) {
      add.push(reminderText(level))
      req.pt.reminded = true
      tracker.ponytail({ reminded: 'contract', level })
      await flush(sink, sink.record('ponytail', { action: 'remind', via: 'contract', level }), (p, b) => $.fs.write(p, b))
    }
    // Phase 6 context pressure (built in; CW_CONTEXT_PRESSURE=0 disables; skipped when a user-level
    // context-pressure hook already adds the same note).
    // Context size: the engine's live window fill (the status line's figure; survives --resume, is absent
    // after /clear or compaction until the next response). Falls back to the last step seen in-process.
    let tokens = ctx.tokens
    try {
      const u = await $.session.usage()
      if (u?.context) tokens = typeof u.context.tokens === 'number' ? u.context.tokens : 0
    } catch { tokens = ctx.tokens }
    let hooksCfg = null
    if (tokens > 0) { try { hooksCfg = await $.settings.read({ key: 'hooks' }) } catch { hooksCfg = null } }
    // Once per conversation (0.20.0); the home layout names the current topic's resume block.
    let layout = null, topic = null
    if (tokens > 0 && !ctx.noted) {
      const root = await $.session.root().catch(() => null)
      layout = root ? await layoutFor($, root) : null
      topic = layout?.topics ? (await stateFor($, root))?.topic ?? null : null
    }
    const p = decidePressure({
      tokens,
      threshold: thresholdFrom(await $.env.get('CW_CONTEXT_PRESSURE_TOKENS'), await $.env.get('CONTEXT_PRESSURE_TOKENS')),
      disabled: (await $.env.get('CW_CONTEXT_PRESSURE')) === '0',
      external: hasExternalPressureHook(hooksCfg),
      noted: ctx.noted, layout, topic,
    })
    if (p) {
      add.push(p.note)
      ctx.noted = true
      ctx.pending = p.tokens
      await flush(sink, sink.record('pressure', { tokens: p.tokens }), (q, b) => $.fs.write(q, b))
    }
    const out = await (add.length ? next({ ...e, context: [...(e.context ?? []), ...add] }) : next(e))
    await fault($, 'prompt.submit', 'after')
    return out
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('prompt.submit', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

  // Phase 3 listing work: drop denied (uninvocable) skills from the model-facing skill listing.
  // The transcript keeps the engine's full record; only what the model reads changes.
  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    await fault($, 'prompt.attachment', 'before')
    const r = await next(e)
    await fault($, 'prompt.attachment', 'after')
    if (typeof r?.text !== 'string' || (await isOff($)) || (await $.env.get('CW_LISTING_TRIM')) === '0') return r
    const t = trimListing(r.text, deniedSkills(await $.settings.read({ key: 'permissions' })))
    await flush(sink, sink.record('listing', { before: t.before, after: t.after, removed: t.removed.length, agentId: e.agentId ?? null }), (p, b) => $.fs.write(p, b))
    return t.removed.length ? { ...r, text: t.text } : r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('prompt.attachment', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

  on('turn.start', async ($, e, next) => {
    await fault($, 'turn.start', 'before')
    const r = await next(e)
    await fault($, 'turn.start', 'after')
    if (e.agentId === undefined) {
      st.requests++
      tracker.turnStart()
      if (ctx.pending) { tracker.pressure(ctx.pending); ctx.pending = null }
      try { sink.setSid(await $.session.id()) } catch {}
    }
    const w = sink.record('turn.start', { turnId: r?.turnId ?? e.turnId ?? null, agentId: e.agentId ?? null })
    await flush(sink, w, (p, b) => $.fs.write(p, b))
    return r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('turn.start', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

  on('turn.step', async function* ($, e, next) {
    await fault($, 'turn.step', 'before')
    if (e.agentId === undefined) {
      const w = sink.record('turn.step', { turnId: e.turnId, index: e.index, model: e.model, effort: e.effort ?? null })
      await flush(sink, w, (p, b) => $.fs.write(p, b))
      st.model = e.model; st.effort = e.effort ?? null; $.ui.status(statusText())
      req.step = `${e.turnId}:${e.index}` // the root-cause gate counts holds per step
      // Collect visible text as it streams (debug: a tool call later in the same response sees it), and the
      // request's usage from its stop chunk (context pressure).
      const debug = req.class === 'debug'
      req.last = '' // the latest step's visible text: at Stop, the final answer (Ponytail's closing line)
      for await (const c of next(e)) {
        if (c?.kind === 'text') req.last += c.text
        if (debug && c?.kind === 'text') req.text += c.text
        else if (c?.kind === 'stop' && c.usage) { const t = contextTokens(c.usage); if (t > 0) ctx.tokens = t }
        yield c
      }
      await fault($, 'turn.step', 'after')
      return // the last next(e)'s result stands
    }
    // Subagents: hold every request to at most Opus 5.5 at high effort (lib/subagent-cap.mjs).
    if ((await $.env.get('CW_SUBAGENT_CAP')) === '0') return yield* next(e)
    const cap = capRequest(e)
    if (!cap) return yield* next(e)
    if (e.index === 0) {
      const w = sink.record('subagent-cap', { agentId: e.agentId, from: cap.from, model: cap.model, effort: cap.effort ?? null })
      await flush(sink, w, (p, b) => $.fs.write(p, b))
    }
    return yield* next(cap.effort === undefined ? { ...e, model: cap.model } : { ...e, model: cap.model, effort: cap.effort })
  }).catch(async function* ($, e, next) { await flush(sink, hookFailed('turn.step', next.error), (p, b) => $.fs.write(p, b)); return yield* next(e) })

  // Subagent cap at spawn: an explicit Fable pick becomes Opus 5.5 so the subagent's identity line matches
  // what serves it. No model given is left alone (the agent's own model may be cheaper); turn.step caps every request.
  on('agent.spawn', async ($, e, next) => {
    await fault($, 'agent.spawn', 'before')
    const cap = e.fork || (await $.env.get('CW_SUBAGENT_CAP')) === '0' || e.model === undefined ? null : capRequest({ model: e.model })
    const r = await (cap ? next({ ...e, model: cap.model }) : next(e))
    await fault($, 'agent.spawn', 'after')
    return r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('agent.spawn', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

  // Phase 4 root-cause gate: hold the first source edit of a debug request until a root cause is stated.
  // Also runs Explain's check on edits (explainCheck below), after the call; a failed check never fails the call.
  on('tool.call', async ($, e, next) => {
    await fault($, 'tool.call', 'before')
    if (await isOff($)) return next(e)
    const after = async (r) => {
      await fault($, 'tool.call', 'after')
      if (e.agentId === undefined && r?.deny === undefined && r?.isError !== true && gatedFile(editTarget(e))) req.pt.edited = true
      // Check note (footer): the time of the last edit to code a test could cover (any agent; markup and styles left out).
      if (r?.deny === undefined && r?.isError !== true && checkableEdit(editTarget(e))) req.codeEditAt = Date.now()
      try { await memoryTrack($, e, r) } catch (err) { await flush(sink, hookFailed('tool.call', err, 'memory-track'), (p, b) => $.fs.write(p, b)) }
      let out = r
      try { out = await explainCheck($, e, r) } catch (err) { await flush(sink, hookFailed('tool.call', err, 'explain-check'), (p, b) => $.fs.write(p, b)) }
      // 0.20.1: what classic.PostToolUse added (Bash: its own hook, after its edits are known), and a compaction in the
      // middle of the turn, seen at the next main-loop call (§5.2): its restore rides on this result.
      // The boundary first: after a compaction the seen sets start over, so the file touched here gets its notes again.
      const add = []
      if (e.agentId === undefined && r?.deny === undefined) {
        try { add.push(...(await boundaryContext($, await boundaries($, 10), { restoreContract: true }))) } catch (err) { await flush(sink, hookFailed('tool.call', err, 'boundary'), (p, b) => $.fs.write(p, b)) }
      }
      if (e.tool !== 'Bash') { try { add.push(...(await toolContext($, e, r))) } catch (err) { await flush(sink, hookFailed('tool.call', err, 'tool-context'), (p, b) => $.fs.write(p, b)) } }
      return add.length && out?.deny === undefined ? { ...out, context: [...(out?.context ?? []), ...add] } : out
    }
    let held = null
    try { held = await memoryHold($, e) } catch (err) { held = null; await flush(sink, hookFailed('tool.call', err, 'memory-hold'), (p, b) => $.fs.write(p, b)) }
    if (held) return held
    if (!req.gates || req.class !== 'debug') return after(await next(e))
    const d = decide(req, e)
    if (d.action === 'deny') {
      // The edits of one model step are one hold: only the first is counted (sameStep marks the rest).
      if (!d.sameStep) { req.denies++; req.deniedStep = req.step; tracker.gate('deny') }
      await flush(sink, sink.record('gate', { gate: 'root-cause', action: 'deny', tool: e.tool, n: req.denies, ...(d.sameStep ? { sameStep: true } : {}) }), (p, b) => $.fs.write(p, b))
      return { deny: denyText(d.file) }
    }
    if (d.reason && !req.released && e.agentId === undefined) {
      req.released = true // decided once per request; later edits are not re-checked
      tracker.gate('release', d.reason)
      await flush(sink, sink.record('gate', { gate: 'root-cause', action: 'release', reason: d.reason, afterDenies: req.denies }), (p, b) => $.fs.write(p, b))
    }
    return after(await next(e))
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('tool.call', next.error, `tool ${e.tool}`), (p, b) => $.fs.write(p, b)); return next(e) })

  on('turn.complete', async ($, e, next) => {
    await fault($, 'turn.complete', 'before')
    const r = await next(e)
    await fault($, 'turn.complete', 'after')
    const u = r?.usage ?? e.usage
    const main = e.agentId === undefined
    const report = main ? parseUsageSection(e.answer) : null
    // 0.20.1: the end of a request (classic.Stop until 0.20.0, §5.4). What Stop sent Claude back with becomes one
    // follow-up the workspace queues; where nothing can be queued (`claude -p`) it goes under the footer.
    let followText = null
    if (main && e.reason === 'answer' && !(await isOff($))) {
      const answeringFollowUp = !!req.followQueued
      req.followQueued = false
      let text = null
      try { text = await endOfRequest($, answeringFollowUp) } catch (err) { await flush(sink, hookFailed('turn.complete', err, 'end-of-request'), (p, b) => $.fs.write(p, b)) }
      if (text) followText = await queueFollowUp($, text)
    }
    if (main && req.pt.edited && activeLevel(pt.level) && e.reason === 'answer') {
      const present = hasClosingLine(e.answer)
      tracker.ponytail({ level: pt.level, closing: present })
      await flush(sink, sink.record('ponytail', { action: 'closing', present, level: pt.level }), (p, b) => $.fs.write(p, b))
    }
    // Check note (lib/explain.mjs checkAfter): footer only, never sent to Claude.
    if (main && req.codeEditAt && !req.checkNoted && e.reason === 'answer') {
      req.checkNoted = true
      const info = checkAfter(ex.commands, req.codeEditAt)
      if (info) {
        tracker.check(info)
        await flush(sink, sink.record('check', info), (p, b) => $.fs.write(p, b))
      }
    }
    // The stop check sent Claude back and a check passed since: the footer says so.
    if (main && req.stopBlocks && !req.stopFixed && e.reason === 'answer' && checkAfter(ex.commands, req.stopCheckAt) === null) {
      req.stopFixed = true
      const info = { status: 'fixed', exit: req.stopExit }
      tracker.stopCheck(info)
      await flush(sink, sink.record('stop-check', info), (p, b) => $.fs.write(p, b))
    }
    const ev = main ? tracker.finish(e.answer) : null
    const w = sink.record('turn.complete', {
      turnId: e.turnId, agentId: e.agentId ?? null, reason: e.reason ?? null,
      usage: u ? { model: u.model, in: u.input_tokens, out: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens } : null,
      usageReport: report ? { present: report.present, claimed: report.applied } : undefined,
      footer: ev?.footer ?? undefined,
    })
    await flush(sink, w, (p, b) => $.fs.write(p, b))
    if (!main || e.reason !== 'answer' || (await isOff($))) return r
    // The active check commands, once per session (and again if they change): a teammate sees what runs through sh -c.
    let checks = null
    const line = checksLine(await checksFor($, await $.session.root().catch(() => null)))
    if (line && line !== checksShown) { checksShown = line; checks = line }
    const text = [ev?.footer, checks, followText].filter(Boolean).join('\n')
    return text ? { ...r, text } : r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('turn.complete', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    await fault($, 'tool.call:Skill', 'before')
    const r = await next(e)
    await fault($, 'tool.call:Skill', 'after')
    const outcome = {
      denied: r?.deny !== undefined ? true : undefined,
      isError: r?.isError === true ? true : undefined,
      errorText: r?.isError || r?.deny !== undefined ? short(r.deny ?? r.text ?? '', 200) : undefined,
    }
    tracker.skillCall(e.skill ?? null, outcome)
    const w = sink.record('tool.call', { tool: 'Skill', skill: e.skill ?? null, agentId: e.agentId ?? null, ...outcome })
    await flush(sink, w, (p, b) => $.fs.write(p, b))
    // 0.20.1: a skill the model loaded is activated and loaded here (skill.prompt and classic.PostToolUse until 0.20.0).
    if (e.skill && !outcome.denied) {
      if (outcome.isError) {
        tracker.skillFailed(e.skill)
        await flush(sink, sink.record('skill.failed', { skill: e.skill, error: outcome.errorText ?? '' }), (p, b) => $.fs.write(p, b))
      } else {
        st.skills++
        tracker.skillPrompt(e.skill)
        tracker.skillLoaded(e.skill)
        if (e.agentId === undefined && !req.skills.includes(e.skill)) req.skills.push(e.skill)
        ex.skills = [...ex.skills, e.skill].slice(-30)
        await flush(sink, sink.record('skill.loaded', { skill: e.skill, agentId: e.agentId ?? null }), (p, b) => $.fs.write(p, b))
        $.ui.status(statusText())
      }
    }
    return r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('tool.call', next.error, `tool ${e.tool}`), (p, b) => $.fs.write(p, b)); return next(e) })

  // Safety check (lib/safety.mjs): refuse force-push, reset --hard, git clean -f, rm -rf on /, ~, . or .git, and Bash reads
  // of .env and key files. Every agent, and also under CW_OFF: it adds nothing to the conversation unless it refuses.
  // CW_SAFETY=0 turns it off. A failure in the check lets the command through (the deny rules still apply).
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await fault($, 'tool.call:Bash:safety', 'before')
    let off = false
    try { off = (await $.env.get('CW_SAFETY')) === '0' } catch {}
    const hit = off || typeof e.command !== 'string' ? null : checkCommand(e.command)
    if (hit) {
      await flush(sink, sink.record('safety', { rule: hit.rule, agent: e.agentId !== undefined }), (p, b) => $.fs.write(p, b))
      return { deny: safetyText(hit) }
    }
    const r = await next(e)
    await fault($, 'tool.call:Bash:safety', 'after')
    return r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('tool.call', next.error, `tool ${e.tool}`), (p, b) => $.fs.write(p, b)); return next(e) })

  // Explain: remember each Bash command and its exit code for the next change record; a successful
  // `git commit` gets a footer hint. Kept in memory only (never written unless /explain runs).
  // Edits made through Bash (lib/bash-edits.mjs): a command that may write is bracketed by two snapshots of the
  // dirty files, and the files it changed count like edits (Ponytail, memory, the check note, Explain).
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await fault($, 'tool.call:Bash', 'before')
    let root = null, before = null
    if (typeof e.command === 'string' && mayWrite(e.command) === 'yes' && (await $.env.get('CW_BASH_EDITS')) !== '0' && !(await isOff($))) {
      root = await $.session.root().catch(() => null)
      if (root) before = await dirtySnapshot($, root).catch(async (err) => { await flush(sink, hookFailed('tool.call', err, 'bash-edits'), (p, b) => $.fs.write(p, b)); return null })
    }
    const r = await next(e)
    await fault($, 'tool.call:Bash', 'after')
    if (before && r?.deny === undefined) { try { await bashEdits($, e, root, before) } catch (err) { await flush(sink, hookFailed('tool.call', err, 'bash-edits'), (p, b) => $.fs.write(p, b)) } }
    // 0.20.1: Ponytail's rule and the edit check for files this command changed (classic.PostToolUse until 0.20.0).
    let out = r
    if (r?.deny === undefined && !(await isOff($))) {
      let add = []
      try { add = await bashContext($, e) } catch (err) { await flush(sink, hookFailed('tool.call', err, 'bash-context'), (p, b) => $.fs.write(p, b)) }
      if (add.length) out = { ...r, context: [...(r?.context ?? []), ...add] }
    }
    if (typeof e.command !== 'string') return out
    const exit = exitFrom(r)
    if (exit === null) return out
    ex.commands = [...ex.commands, { cmd: e.command, exit, at: Date.now(), agent: e.agentId !== undefined }]
    if (ex.commands.length > 200) { const drop = ex.commands.length - 200; ex.commands = ex.commands.slice(drop); ex.since = Math.max(0, ex.since - drop) }
    if (exit === 0 && e.agentId === undefined && isCommit(e.command) && (await $.env.get('CW_EXPLAIN')) !== '0') tracker.explain({ commit: true })
    return out
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('tool.call', next.error, `tool ${e.tool}`), (p, b) => $.fs.write(p, b)); return next(e) })

  // /topic, /explain, /ci (0.20.1): commands the workspace registers at session.start (§5.1). Each answers with one line
  // for the person and, as context the model reads, the command's instructions and what the workspace loaded; then it
  // starts the model on it. Skills with a skill.prompt hook until 0.20.0.
  on('command.run', { command: 'topic' }, async ($, e) => {
    await fault($, 'command.run:topic', 'before')
    return runCommand($, e, 'topic')
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('command.run', next.error, `command ${e.command}`), (p, b) => $.fs.write(p, b)); return { text: `/${e.command} failed in workspace-core; see doctor's hook-errors.` } })

  on('command.run', { command: 'explain' }, async ($, e) => {
    await fault($, 'command.run:explain', 'before')
    return runCommand($, e, 'explain')
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('command.run', next.error, `command ${e.command}`), (p, b) => $.fs.write(p, b)); return { text: `/${e.command} failed in workspace-core; see doctor's hook-errors.` } })

  on('command.run', { command: 'ci' }, async ($, e) => {
    await fault($, 'command.run:ci', 'before')
    return runCommand($, e, 'ci')
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('command.run', next.error, `command ${e.command}`), (p, b) => $.fs.write(p, b)); return { text: `/${e.command} failed in workspace-core; see doctor's hook-errors.` } })

  on('state.set', async ($, e, next) => {
    await fault($, 'state.set', 'before')
    const r = await next(e)
    await fault($, 'state.set', 'after')
    if (e.plugin === 'router' && e.key === 'view' && e.value) {
      const v = e.value
      const w = sink.record('router.view', {
        phase: v.phase ?? null, mode: v.mode ?? null, nativeModel: v.nativeModel ?? null, selectedModel: v.selectedModel ?? null,
        actualModel: v.actualModel ?? null, tier: v.tier ?? null, effort: v.effort ?? null, reason: v.reason ?? null, error: v.error ?? null,
      })
      await flush(sink, w, (p, b) => $.fs.write(p, b))
    }
    return r
  }).catch(async ($, e, next) => { await flush(sink, hookFailed('state.set', next.error), (p, b) => $.fs.write(p, b)); return next(e) })

}
