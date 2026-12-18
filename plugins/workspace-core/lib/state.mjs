// Per-session state (0.20.0, home layout): one JSON file per session, written whole by that session only, kept
// outside the project next to the event log. It holds the current topic and the facts-only records of what each
// request changed (the home layout has no session.md; LOG.md gets only lines someone writes on purpose).
// No prompt text and no command text, except the redacted request title session.md already stores. Pure functions.
import { projectKey } from './events.mjs'

export const STATE_V = 1
export const MAX_RECORDS = 50
export const MAX_AGE_DAYS = 30 // older state files are not read (the engine API cannot delete files)
export const MAX_FILES = 200

export const stateDir = ({ home, xdg, override, root }) =>
  `${override || `${xdg || `${home || ''}/.local/state`}/claude-workspace/state`}/${projectKey(root)}`

export const emptyState = (root = null) => ({ v: STATE_V, root, topic: null, records: [] })

export function parseState(text, root = null) {
  let j = null
  try { j = JSON.parse(String(text ?? '')) } catch { return emptyState(root) }
  if (!j || j.v !== STATE_V) return emptyState(root)
  return { v: STATE_V, root: j.root ?? root, topic: typeof j.topic === 'string' ? j.topic : null, records: Array.isArray(j.records) ? j.records.filter((r) => r && typeof r === 'object') : [] }
}

export const stateText = (s) => JSON.stringify(s, null, 1) + '\n'

export function addRecord(s, rec) {
  return { ...s, records: [...s.records, rec].slice(-MAX_RECORDS) }
}

/** The facts-only record of one request that changed files. */
export function factsRecord({ at, topic, cls, title, files, check, added = {} }) {
  return {
    at, kind: 'request', topic: topic ?? null, class: cls ?? null, title: title || '',
    files: files.slice(0, 20), more: Math.max(0, files.length - 20),
    check: check ? `${check.cmd.length > 80 ? check.cmd.slice(0, 79) + '…' : check.cmd}: exit ${check.exit}` : null,
    recorded: { decisions: added.decisions ?? [], context: added.context ?? [] },
  }
}

/** The automatic-compaction record (mechanical, like 0.19.2's session.md snapshot). */
export function compactRecord({ at, topic, lastCommit, porcelain }) {
  const dirty = String(porcelain ?? '').split('\n').filter(Boolean)
  return { at, kind: 'compact', topic: topic ?? null, lastCommit: lastCommit || null, dirty: dirty.length, files: dirty.slice(0, 10).map((l) => l.trim()) }
}

/** Records of one topic (any session), newer than a date (YYYY-MM-DD, inclusive of that day), newest first. */
export function recordsSince(states, topic, since, max = 5) {
  const all = []
  for (const s of states) for (const r of s.records ?? []) if (r.topic === topic && (!since || String(r.at ?? '') >= since)) all.push(r)
  return all.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, max)
}

export function recordLine(r) {
  if (r.kind === 'compact') return `- ${r.at} · compacted${r.lastCommit ? ` · last commit ${r.lastCommit}` : ''} · ${r.dirty} uncommitted file(s)`
  const files = r.files?.length ? `${r.files.slice(0, 6).join(', ')}${r.files.length > 6 || r.more ? ` and ${r.files.length - 6 + (r.more ?? 0)} more` : ''}` : 'no files'
  const rec = [...(r.recorded?.decisions ?? []), ...(r.recorded?.context ?? [])]
  return `- ${r.at} · ${r.class ? `${r.class}: ` : ''}${r.title || 'changes'} · changed ${files} · check: ${r.check ?? 'none after the last edit'}${rec.length ? ` · recorded ${rec.map((x) => `"${x}"`).join(', ')}` : ''}`
}

/** A file listing entry is recent enough to read (mtimeMs from the lister; unknown counts as recent). */
export const recent = (entry, now = Date.now()) => !(entry?.mtimeMs > 0) || now - entry.mtimeMs <= MAX_AGE_DAYS * 86_400_000
