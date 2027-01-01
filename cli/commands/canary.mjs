// canary: read-only upstream check (Phase 6). Compares the lock's pins with upstream releases.
// Never installs or changes anything.
import { run } from '../lib/run.mjs'
import { checkUpstream } from '../lib/canary.mjs'

export async function canary(ctx, rep) {
  const runner = (cmd, args) => {
    const r = run(cmd, args, { cwd: ctx.home, env: { ...ctx.env, GIT_TERMINAL_PROMPT: '0' }, timeoutMs: 60_000 })
    return { code: r.code, stdout: r.stdout ?? '' }
  }
  const rows = checkUpstream(ctx.lock, { runner })
  for (const r of rows) {
    const line = `${r.name}${r.enabled === false ? ' (optional)' : ''}: ${r.note}`
    if (r.status === 'update') rep.warn(line)
    else if (r.status === 'error' || r.status === 'unknown') rep.info(line)
    else rep.ok(line)
    if (r.rules === null) rep.info('  rule lines: not read (clone or diff failed)')
    else if (r.rules) {
      rep.info(`  rule lines changed in its instruction text: ${r.rules.length} (read them against the other plugins and the project's rules)`)
      for (const x of r.rules) rep.info(`    ${x.file}: ${x.line}`)
    }
  }
  const updates = rows.filter((r) => r.status === 'update').length
  rep.info(updates ? `canary: ${updates} upstream update(s) available; review release notes, bump workspace.lock.json, re-run the live suites` : 'canary: all pins current')
  return { ok: true, rows }
}
