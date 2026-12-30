// Shared engine answers for the $ calls 0.20.1 added (lib-free: each test file keeps its own engine()).
//   command.register: the three commands register at session.start.
//   session.messages: the conversation the boundary check reads; push rows to `rows`, or a compaction with summary().
export const SUMMARY = 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.'

//   session.start: answered unless the test counts it itself ({ start: false }).
export function base(on: any, opts: { sid?: () => string, start?: boolean } = {}) {
  const c = { rows: [] as any[], registered: [] as string[], submitted: [] as string[] }
  if (opts.start !== false) on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('command.register', (_: any, e: any) => { c.registered.push(e.name); return { value: { command: e.name } } })
  on('session.messages', (_: any, e: any) => ({ value: c.rows.slice(-(e?.last ?? c.rows.length)) }))
  if (opts.sid) on('session.id', () => ({ value: opts.sid!() }))
  return c
}

// A compaction as the conversation shows it afterwards: the summary row (and, for /compact, the command row right
// after it, as a real transcript has it).
export function summary(c: { rows: any[] }, uuid: string, manual = false) {
  c.rows.push({ role: 'user', text: `${SUMMARY}\n\nSummary: earlier work.`, toolUses: [], uuid })
  if (manual) c.rows.push({ role: 'user', text: '<command-name>/compact</command-name>', toolUses: [], uuid: `${uuid}-cmd` })
}

// The recent messages that a compaction keeps word for word: they stand after the summary row (126 were seen).
export function kept(c: { rows: any[] }, count: number) {
  for (let i = 0; i < count; i++) c.rows.push({ role: i % 2 ? 'user' : 'assistant', text: `kept ${i}`, toolUses: [], uuid: `kept-${c.rows.length}` })
}
