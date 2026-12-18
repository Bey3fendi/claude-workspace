// Memory layout (0.20.0): where each kind of memory lives, from the optional `memory` key of .claude/workspace.json.
//   project (default, no key): .memory/session.md, .memory/context.md, .memory/decisions.md (behaviour of 0.19.2)
//   home: no session.md; topics under topics/<t>/, each with STATUS.md (its "Resume here" block), context.md, decisions.md
// Any key of the preset can be overridden. Pure functions; register.mjs does the I/O.
import { globToRegex } from './md-memory.mjs'

export const PROJECT = Object.freeze({
  layout: 'project', session: '.memory/session.md', topics: null, resume: null,
  context: Object.freeze(['.memory/context.md']), decisions: Object.freeze(['.memory/decisions.md']),
})
export const HOME = Object.freeze({
  layout: 'home', session: null, topics: 'topics', resume: 'STATUS.md',
  context: Object.freeze(['topics/*/context.md']), decisions: Object.freeze(['topics/*/decisions.md']),
})
export const PRESETS = { project: PROJECT, home: HOME }

// A path from the config: relative, POSIX, no "..", no leading "./" or trailing "/". Anything else is ignored.
const cleanPath = (v) => {
  if (typeof v !== 'string') return undefined
  const p = v.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (!p || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..') || p.includes('**')) return undefined
  return p
}
const cleanList = (v) => {
  if (!Array.isArray(v)) return undefined
  const out = v.map(cleanPath).filter(Boolean)
  return out.length ? out : undefined
}

/** The memory block of a workspace.json (text or object) → a resolved layout. Bad values fall back to the preset's. */
export function layoutOf(workspaceJson) {
  let j = workspaceJson
  if (typeof j === 'string') { try { j = JSON.parse(j) } catch { j = null } }
  const m = j && typeof j === 'object' ? j.memory : null
  if (!m || typeof m !== 'object' || Array.isArray(m)) return PROJECT
  const base = PRESETS[m.layout] ?? PROJECT
  const pick = (k, clean) => {
    if (!(k in m)) return base[k]
    if (m[k] === null && (k === 'session' || k === 'topics')) return null
    return clean(m[k]) ?? base[k]
  }
  const resume = typeof m.resume === 'string' && /^[^/\\]+$/.test(m.resume.trim()) ? m.resume.trim() : base.resume
  const topics = pick('topics', cleanPath)
  return Object.freeze({
    layout: base.layout, session: pick('session', cleanPath), topics,
    resume: topics ? resume ?? 'STATUS.md' : null,
    context: Object.freeze(pick('context', cleanList) ?? []), decisions: Object.freeze(pick('decisions', cleanList) ?? []),
  })
}

/** The memory block install writes for a preset (stored as is, so a reader sees every key). */
export const presetBlock = (name) => { const { layout, session, topics, resume, context, decisions } = PRESETS[name]; return { layout, session, topics, resume, context: [...context], decisions: [...decisions] } }

/** Which memory kind a project-relative path is ('context' | 'decisions'), or null. */
export function memoryKind(layout, rel) {
  if (!rel) return null
  for (const k of ['context', 'decisions']) if (layout[k].some((g) => globToRegex(g).test(rel))) return k
  return null
}

/** The topic a project-relative path belongs to (`topics/<t>/…` → t), or null. */
export function topicOf(layout, rel) {
  if (!layout.topics || !rel) return null
  const pre = `${layout.topics}/`
  if (!rel.startsWith(pre)) return null
  const parts = rel.slice(pre.length).split('/')
  return parts.length >= 2 && parts[0] && !parts[0].startsWith('.') ? parts[0] : null
}

/** Is this the resume file of a topic (topics/<t>/STATUS.md)? */
export const isResumeFile = (layout, rel) => !!(layout.topics && layout.resume && topicOf(layout, rel) && rel === `${layout.topics}/${topicOf(layout, rel)}/${layout.resume}`)

/** A topic's own file of one kind, from the first glob shaped `<topics>/*\/<name>` (null when the layout has none). */
export function topicFile(layout, kind, topic) {
  if (!layout.topics || !topic) return null
  const pre = `${layout.topics}/*/`
  const g = layout[kind].find((x) => x.startsWith(pre) && !x.slice(pre.length).includes('*'))
  return g ? `${layout.topics}/${topic}/${g.slice(pre.length)}` : null
}

/** The paths a section in a topic's file covers when it has no `paths:` line: the topic's own folder. */
export const defaultPathsFor = (layout, rel) => { const t = topicOf(layout, rel); return t ? `${layout.topics}/${t}/**` : null }

/** How a memory file is named in model-facing text: the project layout keeps 0.19.2's bare names. */
export const labelOf = (layout, rel) => (layout.layout === 'project' && PROJECT.context.concat(PROJECT.decisions).includes(rel) ? rel.split('/').pop() : rel)

/**
 * Expand a file glob (`*`, `?`, `{a,b}` within a segment; no `**`) with a directory lister.
 * `list(dir)` → [{ name, kind }] (kind 'file' for files) or throws. Returns project-relative paths, sorted.
 */
export async function expandGlob(glob, list, root) {
  const segs = glob.split('/')
  let cur = ['']
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], last = i === segs.length - 1
    if (!/[*?{]/.test(s)) { cur = cur.map((d) => (d ? `${d}/${s}` : s)); continue }
    const re = globToRegex(s)
    const next = []
    for (const d of cur) {
      let entries = []
      try { entries = await list(d ? `${root}/${d}` : root) } catch { entries = [] }
      for (const en of entries ?? []) {
        if (!en?.name || en.name.startsWith('.') || !re.test(en.name)) continue
        if (last ? en.kind !== 'file' : en.kind === 'file') continue
        next.push(d ? `${d}/${en.name}` : en.name)
      }
    }
    cur = next
  }
  return [...new Set(cur)].sort()
}

/**
 * Edit allow rules for the layout's memory files (written to settings.local.json by install). A `*` segment becomes `**`,
 * which also matches a topic at any depth (checked live, Claude Code 2.1.352: `Edit(topics/**\/STATUS.md)` allowed
 * topics/a/STATUS.md and topics/a/deep/… and refused topics/a/other.md).
 */
export function allowRules(layout) {
  if (layout.layout === 'project') return ['Edit(.memory/**)']
  const wide = (g) => g.split('/').map((s) => (s === '*' ? '**' : s)).join('/')
  const out = [...layout.context, ...layout.decisions].map((g) => `Edit(${wide(g)})`)
  if (layout.topics && layout.resume) out.push(`Edit(${layout.topics}/**/${layout.resume})`)
  if (layout.session) out.push(`Edit(${layout.session})`)
  return [...new Set(out)]
}

/** Template switches for the workspace file (templates/CLAUDE.workspace.md). */
export const templateVars = (layout) => ({ mdMemory: layout.layout === 'project', homeMemory: layout.layout !== 'project', topics: layout.topics ?? '', resume: layout.resume ?? '' })
