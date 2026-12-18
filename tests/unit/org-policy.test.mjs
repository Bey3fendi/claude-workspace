// Static guard (v0.20.1 design D7): workspace-core hooks no event that an organization's security plugin skips for
// user-tier hooks under a Team or Enterprise login (cc-plugin-sec-default, seen 2026-12-18). A hook there would work
// on a personal login and silently do nothing on a Team one, so a feature must use a channel that runs on both.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const PLUGIN = new URL('../../plugins/workspace-core/', import.meta.url).pathname
const SKIPPED = ['skill.prompt', 'prompt.compose', 'prompt.attachment', 'session.append', 'session.compact']
const hooked = (src) => [...src.matchAll(/\bon\(\s*['"]([\w.]+)['"]/g)].map((m) => m[1])

const modules = () => {
  const dir = join(PLUGIN, 'hooks')
  const spec = JSON.parse(readFileSync(join(dir, 'hooks.json'), 'utf8'))
  return (spec.modules ?? []).map((m) => join(dir, m))
}

test('no hook on an event the org policy skips', () => {
  for (const file of modules()) {
    const bad = hooked(readFileSync(file, 'utf8')).filter((ev) => ev.startsWith('classic.') || (SKIPPED.includes(ev) && ev !== 'prompt.attachment'))
    assert.deepEqual(bad, [], `${file} hooks ${bad.join(', ')}: skipped under a Team login (see docs/v0.20.1-org-policy-design.md)`)
  }
})

// prompt.attachment is skipped too; the listing trim stays only because losing it costs nothing but tokens (§2 D6).
test('the only skipped-event hook kept is the optional listing trim', () => {
  for (const file of modules()) {
    const kept = hooked(readFileSync(file, 'utf8')).filter((ev) => ev === 'prompt.attachment')
    assert.ok(kept.length <= 1, `${file}: more than one prompt.attachment hook`)
  }
})

test('/topic, /explain and /ci are commands, not skills', () => {
  for (const name of ['topic', 'explain', 'ci']) assert.equal(existsSync(join(PLUGIN, 'skills', name)), false, `skills/${name} is back`)
  const src = readFileSync(join(PLUGIN, 'hooks/register.mjs'), 'utf8')
  for (const name of ['topic', 'explain', 'ci']) {
    assert.match(src, new RegExp(`\\$\\.command\\.register\\(\\{ name: '${name}'`))
    assert.match(src, new RegExp(`on\\('command\\.run', \\{ command: '${name}' \\}`))
  }
})

test('the plugin ships no skills folder the commands replaced', () => {
  const skills = join(PLUGIN, 'skills')
  if (!existsSync(skills)) return
  assert.deepEqual(readdirSync(skills).filter((n) => ['topic', 'explain', 'ci'].includes(n)), [])
})
