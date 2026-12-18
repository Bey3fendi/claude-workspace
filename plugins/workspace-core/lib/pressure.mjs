// Context pressure (Phase 6, built in): when the conversation's context is large, ask Claude to
// recommend /clear or /compact at the next natural stopping point, with a cold-start handoff note.
// Size = input + cache-read + cache-creation tokens of the main loop's latest model request, as the
// engine reports it (turn.step usage); no transcript parsing. Pure functions; register.mjs owns state.

export const DEFAULT_THRESHOLD = 300_000

/** Context tokens of one request's usage (ModelUsage), or 0 when unknown. */
export function contextTokens(u) {
  if (!u) return 0
  const n = (x) => (Number.isFinite(x) && x > 0 ? x : 0)
  return n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens)
}

/** Threshold from CW_CONTEXT_PRESSURE_TOKENS (or the user-level hook's CONTEXT_PRESSURE_TOKENS); bad values fall back. */
export function thresholdFrom(...values) {
  for (const v of values) if (typeof v === 'string' && /^\d+$/.test(v.trim()) && Number(v) > 0) return Number(v)
  return DEFAULT_THRESHOLD
}

/** A user-level hook that already does this (e.g. ~/.claude/hooks/context-pressure.sh): avoid a second note. */
export function hasExternalPressureHook(hooks) {
  const groups = Array.isArray(hooks?.UserPromptSubmit) ? hooks.UserPromptSubmit : []
  return groups.some((g) => (g?.hooks ?? []).some((h) => /context-pressure/i.test(String(h?.command ?? ''))))
}

/**
 * The note (0.20.0: once per conversation; COMPACT to go on with the same work, CLEAR to switch). `layout` is
 * lib/layout.mjs's object: the home layout's handoff goes into the current topic's resume block, not session.md.
 */
export function pressureNote(tokens, { layout = null, topic = null, resumeFile = null } = {}) {
  const k = Math.round(tokens / 1000)
  const head = `[workspace: context pressure] This conversation is at about ${k}K tokens of context. Only at a natural stopping point ` +
    '(a verified unit of work has just finished; never mid-task, and not just because of this note) do this: '
  const tail = 'Use COMPACT when the next work continues this same task (the conversation is summarised and goes on); use CLEAR when the ' +
    'next work is a different task, or when everything needed is written down. (3) Tell the user to run the command. ' +
    'This note comes once per conversation. If you are mid-task, keep it in mind and do this at the next stopping point.'
  if (!layout || layout.layout === 'project') {
    return head +
      '(1) Append a handoff block to the BOTTOM of .memory/session.md (format is in its header), written so a Claude with ' +
      'zero memory of this chat can pick it up cold: goal; done (verified); key decisions; ruled out; next step; file paths. ' +
      'Put any new decision with its reason in .memory/decisions.md and any durable module fact in .memory/context.md, ' +
      'each section with a <!-- paths: ... --> line. session.md is re-loaded automatically after /clear and /compact, so nothing needs to be pasted back. ' +
      '(2) End your reply with **CLEAR** or **COMPACT** plus a one-line reason. ' + tail
  }
  const where = resumeFile ?? (topic ? `${layout.topics}/${topic}/${layout.resume}` : `the ${layout.resume} of the topic this work belongs to (${layout.topics}/<topic>/${layout.resume})`)
  return head +
    `(1) Replace the "## Resume here (as of YYYY-MM-DD)" block at the top of ${where}, written so a Claude with zero memory of this ` +
    'chat can pick it up cold: Goal; Open question (word for word, with the options shown); Files (full paths); Verified; Not verified; ' +
    `Next; last line "/topic ${topic ?? '<topic>'}". Put any new decision with its reason in that topic's decisions.md, and do anything ` +
    'your CLAUDE.md asks for at a handoff. (2) End your reply with **CLEAR** or **COMPACT** plus a one-line reason; after CLEAR, ' +
    `give the user the line to type in the new conversation: /topic ${topic ?? '<topic>'}. ` + tail
}

/** Decide for one human prompt. `noted`: the note was already given in this conversation (0.20.0: once only). */
export function decidePressure({ tokens, threshold = DEFAULT_THRESHOLD, disabled = false, external = false, noted = false, layout = null, topic = null }) {
  if (disabled || external || noted || !(tokens > threshold)) return null
  return { tokens, note: pressureNote(tokens, { layout, topic }) }
}
