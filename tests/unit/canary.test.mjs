import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSemver, cmpSemver, parseLsRemote, latestTag, judgePlugin, checkUpstream, ruleLines } from '../../cli/lib/canary.mjs'

const LS = [
  'aaaa000000000000000000000000000000000000\tHEAD',
  'aaaa000000000000000000000000000000000000\trefs/heads/main',
  '1111111111111111111111111111111111111111\trefs/tags/v7.0.1',
  'bbbb000000000000000000000000000000000000\trefs/tags/v7.1.0',
  'cccc000000000000000000000000000000000000\trefs/tags/v7.1.0^{}',
  'dddd000000000000000000000000000000000000\trefs/tags/v8.0.0-beta.1',
  'eeee000000000000000000000000000000000000\trefs/tags/nightly',
].join('\n')

test('semver parse/compare: pre-release ranks below its release', () => {
  assert.equal(parseSemver('v7.1.0').minor, 1)
  assert.equal(parseSemver('nightly'), null)
  assert.ok(cmpSemver(parseSemver('7.1.0'), parseSemver('7.0.9')) > 0)
  assert.ok(cmpSemver(parseSemver('8.0.0-beta.1'), parseSemver('8.0.0')) < 0)
})

test('ls-remote: HEAD, tags, peeled sha preferred; latest stable ignores pre-releases', () => {
  const r = parseLsRemote(LS)
  assert.equal(r.head.slice(0, 4), 'aaaa')
  assert.equal(r.tags.find((t) => t.name === 'v7.1.0').sha.slice(0, 4), 'cccc')
  assert.equal(latestTag(r.tags).name, 'v7.1.0')
  assert.equal(latestTag([]), null)
})

const pin = (v, sha) => ({ name: 'superpowers', upstreamVersion: v, source: { url: 'u', sha } })
test('plugin verdicts: update / current / ahead / unknown / error', () => {
  const r = parseLsRemote(LS)
  assert.equal(judgePlugin(pin('7.0.1', '1'.repeat(40)), r).status, 'update')
  const cur = judgePlugin(pin('7.1.0', 'cccc000000000000000000000000000000000000'), r)
  assert.equal(cur.status, 'current'); assert.equal(cur.pinnedTag, 'v7.1.0'); assert.equal(cur.note, 'up to date')
  assert.match(judgePlugin(pin('7.1.0', 'f'.repeat(40)), r).note, /not the tagged one/)
  assert.equal(judgePlugin(pin('9.0.0', 'f'.repeat(40)), r).status, 'ahead')
  assert.equal(judgePlugin(pin('7.0.1', 'x'), { head: 'h', tags: [] }).status, 'unknown')
  assert.equal(judgePlugin(pin('7.0.1', 'x'), null).status, 'error')
})

test('checkUpstream: only url-pinned plugins; runner failures become error rows; never throws', () => {
  const lock = { plugins: [{ name: 'core', source: './p' }, { ...pin('7.0.1', '1'.repeat(40)) }, { name: 'r', upstreamVersion: '1.0.0', source: { url: 'bad', sha: 's' }, enabled: false }] }
  const calls = []
  const runner = (cmd, args) => { calls.push([cmd, ...args].join(' ')); return cmd === 'git' && args.includes('bad') ? { code: 128, stdout: '' } : cmd === 'git' ? { code: 0, stdout: LS } : { code: 0, stdout: '15.8.0\n' } }
  const rows = checkUpstream(lock, { runner })
  assert.deepEqual(rows.map((r) => [r.name, r.status]), [["superpowers", "update"], ["r", "error"]])
  assert.equal(rows[1].enabled, false)
  assert.ok(calls.every((c) => !/install|add|update/.test(c)), 'read-only commands only')
})

// 0.21.1: at an update, the rule lines that changed in the plugin's instruction text, so a clash is seen before a bump.
const DIFF = [
  'diff --git a/skills/tdd/SKILL.md b/skills/tdd/SKILL.md',
  '--- a/skills/tdd/SKILL.md',
  '+++ b/skills/tdd/SKILL.md',
  '@@ -3 +3,2 @@',
  '-You MUST write a failing test first.',
  '+Write a failing test first.',
  '+Never skip the review.',
  'diff --git a/skills/old/SKILL.md b/skills/old/SKILL.md',
  '--- a/skills/old/SKILL.md',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-End your reply with the closing line.',
].join('\n')

test('ruleLines: added and removed lines with a rule word, each with its file; other lines left out', () => {
  assert.deepEqual(ruleLines(DIFF), [
    { file: 'skills/tdd/SKILL.md', line: '-You MUST write a failing test first.' },
    { file: 'skills/tdd/SKILL.md', line: '+Never skip the review.' },
    { file: 'skills/old/SKILL.md', line: '-End your reply with the closing line.' },
  ])
  assert.deepEqual(ruleLines(''), [])
})

test('checkUpstream: an update reads the rule lines between the pin and the latest tag; a current pin clones nothing', () => {
  const lock = { plugins: [{ ...pin('7.0.1', '1'.repeat(40)) }, { ...pin('7.1.0', 'cccc000000000000000000000000000000000000'), name: 'cur', source: { url: 'c', sha: 'cccc000000000000000000000000000000000000' } }] }
  const calls = []
  const runner = (cmd, args) => { calls.push(args.join(' ')); return args[0] === 'ls-remote' ? { code: 0, stdout: LS } : args.includes('diff') ? { code: 0, stdout: DIFF } : { code: 0, stdout: '' } }
  const rows = checkUpstream(lock, { runner, tempDir: () => '/nonexistent/cw-canary-test' })
  assert.equal(rows[0].rules.length, 3)
  assert.ok(calls.some((c) => c.includes(`diff --unified=0 ${'1'.repeat(40)} cccc000000000000000000000000000000000000`)), calls.join('\n'))
  assert.equal(rows[1].rules, undefined)
  assert.equal(calls.filter((c) => c.startsWith('clone')).length, 1)
  const failed = checkUpstream({ plugins: [{ ...pin('7.0.1', '1'.repeat(40)) }] }, { runner: (c, a) => a[0] === 'ls-remote' ? { code: 0, stdout: LS } : { code: 128, stdout: '' }, tempDir: () => '/nonexistent/x' })
  assert.equal(failed[0].rules, null)
})
