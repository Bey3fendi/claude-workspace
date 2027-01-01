// Upstream canary (Phase 6): read-only comparison of the pins in workspace.lock.json with what upstream
// offers now. Network reads only (`git ls-remote`; at an update a blob-less clone into a temp dir, then removed);
// never installs or changes anything.
// Pure parsing/judging below; `checkUpstream` does the I/O through an injectable runner.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export function parseSemver(s) {
  const m = String(s ?? '').trim().match(SEMVER)
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? null, raw: String(s).trim() } : null
}

export function cmpSemver(a, b) {
  for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] - b[k]
  if (a.pre === b.pre) return 0
  return a.pre ? -1 : 1 // a release outranks its pre-release
}

/** `git ls-remote <url>` output → { head, tags: [{ name, sha }] } (peeled tags preferred). */
export function parseLsRemote(text) {
  const tags = new Map()
  let head = null
  for (const line of String(text ?? '').split('\n')) {
    const [sha, ref] = line.trim().split(/\s+/)
    if (!sha || !ref) continue
    if (ref === 'HEAD') head = sha
    else if (ref.startsWith('refs/tags/')) {
      const peeled = ref.endsWith('^{}')
      const name = ref.slice('refs/tags/'.length).replace(/\^\{\}$/, '')
      if (peeled || !tags.has(name)) tags.set(name, sha)
    }
  }
  return { head, tags: [...tags].map(([name, sha]) => ({ name, sha })) }
}

/** Newest stable semver tag, or null. */
export function latestTag(tags) {
  const stable = tags.map((t) => ({ ...t, v: parseSemver(t.name) })).filter((t) => t.v && !t.v.pre)
  stable.sort((a, b) => cmpSemver(b.v, a.v))
  return stable[0] ?? null
}

/**
 * Judge one pinned plugin. status: 'current' | 'update' (newer release) | 'ahead' (pin newer than the
 * latest release, e.g. pinned to a commit) | 'unknown' (no comparable data) | 'error'.
 */
export function judgePlugin(p, remote) {
  if (!remote) return { name: p.name, status: 'error', pinned: p.upstreamVersion ?? null, note: 'upstream not reachable' }
  const pinSha = p.source?.sha ?? null
  const pinnedTag = remote.tags.find((t) => t.sha === pinSha)
  const latest = latestTag(remote.tags)
  const pv = parseSemver(p.upstreamVersion)
  const base = { name: p.name, pinned: p.upstreamVersion ?? null, pinSha: pinSha?.slice(0, 12) ?? null, latest: latest?.name ?? null, pinnedTag: pinnedTag?.name ?? null }
  if (!latest || !pv) return { ...base, status: 'unknown', note: latest ? 'pin has no semver' : 'upstream has no release tags' }
  const c = cmpSemver(latest.v, pv)
  if (c > 0) return { ...base, status: 'update', note: `${latest.name} available (pinned ${p.upstreamVersion})` }
  if (c < 0) return { ...base, status: 'ahead', note: `pin is newer than the latest release ${latest.name}` }
  const shaNote = pinnedTag ? '' : ' (pinned commit is not the tagged one)'
  return { ...base, status: 'current', note: `up to date${shaNote}` }
}

// The instruction text of a plugin: what it tells Claude. A rule line in it is one that says what Claude must do.
// shortcut: text a hook builds in its own code is not read (ponytail's fallback when its SKILL.md is missing); add
// the file here when a pinned plugin injects text that way.
const RULE_FILES = ['skills/*/SKILL.md', 'commands/*.md', 'agents/*.md', 'hooks/*.md']
const RULE_WORDS = /\b(MUST|NEVER|ALWAYS|REQUIRED)\b|\b(do not|don't|end with|end your reply|at most|only when)\b/i

/** The added and removed lines of a `git diff` that carry a rule word, each with its file. */
export function ruleLines(diff) {
  const out = []
  let file = null
  for (const l of String(diff ?? '').split('\n')) {
    const d = l.match(/^diff --git a\/(.+?) b\//)
    if (d) { file = d[1]; continue }
    if (l.startsWith('+++') || l.startsWith('---')) continue
    if ((l[0] === '+' || l[0] === '-') && RULE_WORDS.test(l)) out.push({ file, line: l.slice(0, 200) })
  }
  return out
}

// The rule lines between the pin and the latest tag; null when the clone or the diff fails.
function changedRules(p, latestSha, runner, dir) {
  try {
    if (runner('git', ['clone', '-q', '--filter=blob:none', '--no-checkout', '--', p.source.url, dir]).code !== 0) return null
    const d = runner('git', ['-C', dir, 'diff', '--unified=0', p.source.sha, latestSha, '--', ...RULE_FILES])
    return d.code === 0 ? ruleLines(d.stdout) : null
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

/** I/O: runner(cmd, args) → { code, stdout }. Returns rows for every upstream in the lock; an update also has `rules`. */
export function checkUpstream(lock, { runner, tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cw-canary-')) } = {}) {
  const rows = []
  for (const p of lock.plugins.filter((p) => p.source?.url)) {
    const r = runner('git', ['ls-remote', '--', p.source.url])
    const remote = r.code === 0 ? parseLsRemote(r.stdout) : null
    const row = { ...judgePlugin(p, remote), enabled: p.enabled !== false }
    if (row.status === 'update') row.rules = changedRules(p, remote.tags.find((t) => t.name === row.latest).sha, runner, tempDir())
    rows.push(row)
  }
  return rows
}
