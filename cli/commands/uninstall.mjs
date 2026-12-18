// uninstall: removes exactly what the workspace added. A touched file that nobody edited since
// install is restored byte-for-byte from its backup (or deleted if it did not exist before).
// A file edited since install gets key-level removal of our entries only.
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { pluginUninstall, marketplaceRemove, otherProjectsUsing } from '../lib/claude.mjs'
import { loadManifest } from '../lib/manifest.mjs'
import { NO_ATTRIBUTION, removeDenies, removeRules, removeMarketplaceKeys } from '../lib/settings.mjs'
import { removeBlock } from '../lib/gitignore.mjs'
import { TARGETS, removeImport } from '../lib/claude-md.mjs'
import { WORKSPACE_DIR } from '../lib/context.mjs'
import { readUserSettings, removeTrust, writeUserSettings } from '../lib/automode.mjs'
import { hashFile, readMaybe, readJsonFile, writeAtomic, writeJsonIfChanged, rmrf, removeEmptyDirs, UserError } from '../lib/util.mjs'
import { rmSync, existsSync } from 'node:fs'

export async function uninstall(ctx, rep) {
  const m = loadManifest(ctx)
  if (!m) throw new UserError(`no workspace manifest in ${ctx.projectRoot} (${WORKSPACE_DIR}/manifest.json); nothing to uninstall`)

  // Decide per file BEFORE Claude Code's own uninstall edits settings.json.
  const untouched = Object.fromEntries(Object.entries(m.files).map(([rel, f]) => [rel, hashFile(ctx.p(rel)) === f.postHash]))

  // Plugins and a marketplace the project had before the first install (0.20.0 records them) stay as they were.
  const pre = m.preexisting ?? { marketplace: null, enabledPlugins: {}, plugins: [] }
  for (const id of m.plugins) {
    if (pre.plugins.includes(id)) { rep.info(`kept ${id}: it was installed in this project before the workspace`); continue }
    const r = pluginUninstall(ctx, id)
    if (r.ok) rep.change(`uninstalled ${id}`)
    else if (r.result?.failureCode !== 'not_installed') rep.warn(`claude plugin uninstall ${id}: ${r.message}`)
  }
  // Removing the marketplace would uninstall its plugins in every other project too (one per-user registry),
  // so it stays registered while another project uses it. This project's settings keys go either way (below).
  const others = otherProjectsUsing(ctx, m.marketplace.name)
  if (others.size) rep.info(`kept marketplace ${m.marketplace.name} registered for this user: ${others.size} other project(s) still use it`)
  else if (pre.marketplace || pre.plugins.length) rep.info(`kept marketplace ${m.marketplace.name} registered: this project declared it before the workspace`)
  else {
    const mr = marketplaceRemove(ctx, m.marketplace.name)
    if (mr.ok) rep.change(`removed marketplace ${m.marketplace.name} (project scope)`)
    else rep.info(`marketplace ${m.marketplace.name}: ${mr.message}`)
  }

  let exact = true
  for (const [rel, f] of Object.entries(m.files)) {
    const abs = ctx.p(rel)
    if (untouched[rel]) {
      if (f.existedBefore) {
        const b = readMaybe(ctx.p(f.backup))
        if (b == null) throw new UserError(`backup missing for ${rel} (${f.backup}); leaving ${WORKSPACE_DIR} in place`)
        if (hashFile(abs) !== f.preHash) { writeAtomic(abs, b); rep.change(`restored ${rel} (byte-exact)`) }
      } else if (readMaybe(abs) != null) { rmSync(abs); rep.change(`removed ${rel}`) }
      continue
    }
    exact = false
    keyLevel(ctx, rep, rel, f, m)
  }

  // md-memory files: a template nobody wrote in is removed; a file with notes is the user's memory and stays.
  for (const [rel, f] of Object.entries(m.memoryFiles ?? {})) {
    const h = hashFile(ctx.p(rel))
    if (h == null) continue
    if (h === f.createdHash) { rmSync(ctx.p(rel)); rep.change(`removed ${rel} (unused template)`) }
    else rep.info(`kept ${rel}: it holds your project memory (delete it yourself if you no longer want it)`)
  }
  removeEmptyDirs(ctx.p('.memory'), ctx.projectRoot)
  // Explain's files are the developer's own notes: kept, and named, since without the gitignore block they show as untracked.
  if (existsSync(ctx.p('.explain'))) rep.warn('kept .explain/: your local /explain notes; no longer gitignored, so delete it or ignore it yourself')

  // --trust-remote's line in ~/.claude/settings.json (only that line; the rest of the user's settings stay).
  if (m.autoMode?.line) {
    try {
      const r = removeTrust(readUserSettings(ctx), m.autoMode.line, m.autoMode.created)
      if (r.removed) { writeUserSettings(ctx, r.settings); rep.change(`removed "${m.autoMode.line}" from autoMode.environment in ${ctx.configDir}/settings.json`) }
    } catch (err) { rep.warn(`left autoMode.environment in ${ctx.configDir}/settings.json as is: ${err.message}`) }
  }

  rmrf(ctx.p(WORKSPACE_DIR))
  if (!m.claudeDirExisted) removeEmptyDirs(ctx.p('.claude'), ctx.projectRoot)
  rep.info(exact ? 'all touched files returned to their pre-install bytes' : 'some files were edited after install: only workspace entries were removed from them')
  return { ok: rep.failures.length === 0, exact }
}

function keyLevel(ctx, rep, rel, f, m) {
  const pre = m.preexisting ?? { marketplace: null, enabledPlugins: {}, plugins: [] }
  const abs = ctx.p(rel)
  const cur = readMaybe(abs)
  if (cur == null) return
  if (rel === '.claude/settings.json') {
    let s = readJsonFile(abs)
    s = removeMarketplaceKeys(removeDenies(s, m.addedDenies), m.marketplace.name)
    // what the project had before the first install comes back (0.20.0: e.g. plugins it enabled by hand)
    if (Object.keys(pre.enabledPlugins).length) s = { ...s, enabledPlugins: { ...(s.enabledPlugins ?? {}), ...pre.enabledPlugins } }
    if (pre.marketplace) s = { ...s, extraKnownMarketplaces: { ...(s.extraKnownMarketplaces ?? {}), [m.marketplace.name]: pre.marketplace } }
    if (m.attributionAdded && isDeepStrictEqual(s.attribution, NO_ATTRIBUTION)) { const { attribution, ...rest } = s; s = rest }
    for (const id of m.disabledPlugins ?? []) {
      if (s.enabledPlugins?.[id] !== false) continue
      const { [id]: _, ...rest } = s.enabledPlugins
      s = Object.keys(rest).length ? { ...s, enabledPlugins: rest } : (({ enabledPlugins, ...o }) => o)(s)
    }
    if (!f.existedBefore && !Object.keys(s).length) { rmSync(abs); rep.change(`removed ${rel}`) }
    else if (writeJsonIfChanged(abs, s)) rep.change(`removed workspace keys from ${rel} (file was edited after install; other content kept)`)
  } else if (rel === TARGETS.project || rel === TARGETS.local) {
    // only the managed import block (and the blank line install put before it) goes
    const t = removeImport(cur.toString('utf8'))
    if (!f.existedBefore && !t.trim()) { rmSync(abs); rep.change(`removed ${rel}`) }
    else if (t !== cur.toString('utf8')) { writeAtomic(abs, t); rep.change(`removed workspace import from ${rel} (file was edited after install; other content kept)`) }
  } else if (rel === '.claude/settings.local.json') {
    const s = removeRules(readJsonFile(abs), 'allow', m.addedAllows ?? [])
    if (!f.existedBefore && !Object.keys(s).length) { rmSync(abs); rep.change(`removed ${rel}`) }
    else if (writeJsonIfChanged(abs, s)) rep.change(`removed workspace allow rules from ${rel} (file was edited after install; other content kept)`)
  } else if (rel === '.gitignore') {
    const t = removeBlock(cur.toString('utf8'))
    if (!f.existedBefore && !t.trim()) { rmSync(abs); rep.change(`removed ${rel}`) }
    else if (t !== cur.toString('utf8')) { writeAtomic(abs, t); rep.change(`removed managed block from ${rel}`) }
  } else if (rel === '.caveman.json') { // only in manifests from before 0.9.0 (repair drops it)
    let v = null
    try { v = JSON.parse(cur.toString('utf8')) } catch {}
    if (!f.existedBefore && isDeepStrictEqual(v, { defaultMode: 'lite' })) { rmSync(abs); rep.change(`removed ${rel}`) }
    else rep.warn(`${rel} was edited after install; left in place`)
  } else if (rel === '.claude/workspace.json') {
    if (!f.existedBefore) { rmSync(abs); rep.change(`removed ${rel}`) }
  }
}
