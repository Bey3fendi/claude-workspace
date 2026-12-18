// Resume blocks (0.20.0, home layout): the "## Resume here" section at the top of a topic's STATUS.md.
// It holds what a fresh session needs to pick the topic up cold, and it is replaced at each handoff.
// `/topic <t>` loads it; the Stop hook checks it when a request changed it. Pure functions.

export const HEADING = 'Resume here'
export const FIELDS = ['Goal', 'Open question', 'Files', 'Verified', 'Not verified', 'Next']

/** The block format, as told to the model. */
export const formatText = (topic = '<topic>') => [
  `  ## ${HEADING} (as of YYYY-MM-DD)`,
  '  - Goal: one line.',
  '  - Open question: "the question, word for word" Options: A) …; B) …   (or: none)',
  '  - Files: /full/path/one.md; /full/path/two.mjs',
  '  - Verified: what was run or checked, with results.',
  '  - Not verified: what was not.',
  '  - Next: the next step.',
  `  /topic ${topic}`,
].join('\n')

/** The "## Resume here" section of a STATUS.md, or null. */
export function resumeBlock(text) {
  const parts = String(text ?? '').split(/^(?=## )/m)
  const raw = parts.find((p) => new RegExp(`^## ${HEADING}\\b`, 'i').test(p))
  if (!raw) return null
  const body = raw.replace(/\s+$/, '')
  const head = body.split('\n')[0]
  const asOf = head.match(/\(as of (\d{4}-\d{2}-\d{2})\)/i)?.[1] ?? null
  const fields = {}
  for (const line of body.split('\n').slice(1)) {
    const m = line.match(/^\s*[-*]\s*([A-Za-z ]+?):\s*(.*)$/)
    if (!m) continue
    const k = FIELDS.find((f) => f.toLowerCase() === m[1].trim().toLowerCase())
    if (k && !(k in fields)) fields[k] = m[2].trim()
  }
  const last = body.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? ''
  return { text: body, asOf, fields, last }
}

/** The paths named on the Files line (";" or "," separated; backticks dropped). */
export function filesOf(block) {
  const v = block?.fields?.Files ?? ''
  return v.split(/[;,]/).map((s) => s.trim().replace(/^`|`$/g, '').trim()).filter((s) => s && !/^none\b/i.test(s))
}

/**
 * What is wrong with a block: missing date, missing fields, a closing line that does not name this topic,
 * and paths that do not exist (`exists(path)` answers for each, already resolved by the caller).
 */
export function resumeDefects(block, topic, missing = []) {
  if (!block) return []
  const out = []
  if (!block.asOf) out.push(`the heading has no "(as of YYYY-MM-DD)"`)
  const absent = FIELDS.filter((f) => !(f in block.fields))
  if (absent.length) out.push(`missing ${absent.map((f) => `"${f}:"`).join(', ')}`)
  for (const f of FIELDS.filter((f) => f in block.fields && !block.fields[f])) out.push(`"${f}:" is empty (write "none" if there is nothing)`)
  if (!new RegExp(`^/topic\\s+${topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`).test(block.last)) out.push(`the last line is not "/topic ${topic}"`)
  if (missing.length) out.push(`these files do not exist: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}`)
  return out
}

export function defectText(file, defects) {
  return `[md-memory] The "${HEADING}" block in ${file} was changed in this request and is not complete: ${defects.join('; ')}. ` +
    'A fresh session resumes from this block alone, so fix it now, in place. The format:\n\n' + formatText(file.split('/').slice(-2, -1)[0]) +
    '\n\nThen finish your reply as before.'
}

/** Match a typed topic name against the topic folders: exact, then prefix, then substring (case ignored). */
export function matchTopic(arg, topics) {
  const a = String(arg ?? '').trim().toLowerCase()
  if (!a) return []
  const lc = topics.map((t) => [t, t.toLowerCase()])
  for (const test of [(t) => t === a, (t) => t.startsWith(a), (t) => t.includes(a)]) {
    const hit = lc.filter(([, t]) => test(t)).map(([t]) => t)
    if (hit.length) return hit
  }
  return []
}
