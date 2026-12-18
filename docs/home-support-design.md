# v0.20.0: home support (design)

Status: built, 2026-12-18 (branch `home-support`). §12 records where the build differs from the draft.
Source of the scope: the DefensX home design (`~/DefensX/topics/defensx-home/specs/2026-12-18-defensx-home-design.md`, §4.4 and §4.5).
The plugin stays generic. Nothing in it names DefensX.

## 1. Goal

workspace-core runs in a "home": a folder that holds several lines of work (topics) and the repos they touch. It works there without `session.md`.
- Each topic carries its own state in a **resume block**. `/continue <topic>` loads it.
- Each topic carries its own **memory** (decisions, facts).
- Every other project keeps today's behaviour. With no `memory` key in `.claude/workspace.json`, nothing changes.

Not in scope:
- sessions started inside a repo under the home (Claude Code does not inherit settings, so the plugin is not loaded there);
- the v1.0 plan (`archive/v0.20.0-m1`), except M1 (§10);
- writing `LOG.md` or `NOW.md`. The plugin never touches either file.

## 2. Decisions

| # | Decision | Source |
|---|---|---|
| D1 | M1 (hook errors recorded and shown, CI runs the engine tests) is cherry-picked from `99f7f7e`. M0 is not: the merge `9c6d748` adds nothing beyond M1 except M0.1, and M1 does not use the M0.2/M0.3 files. | [you] 2026-12-18 |
| D2 | In the home layout, the facts-only end-of-request record goes to the **per-session state file**, not `LOG.md`. `LOG.md` gets lines only when someone writes one on purpose. | [you] 2026-12-18 |
| D3 | `install` and `repair` **merge into** an existing `.claude/settings.json` and never replace it. The deny list, the plugins already enabled, and hooks such as the home's `SessionStart` `pending.sh` stay as they are. | [you] 2026-12-18 |
| D4 | `~/.claude/hooks/context-pressure.sh` is removed only when v0.20.0 ships (§11). | [you] 2026-12-18 |
| D5 | A layout config, not a `home: true` switch: roles are mapped to paths, and today's layout is the default. | Claude's call: keeps the plugin generic (home spec Q16) |
| D6 | No session.md in the home; the current state lives in NOW.md and the resume blocks. | home spec Q14 |

## 3. The memory layout

There is an optional `memory` key in `.claude/workspace.json`. When it is missing, the `project` layout applies.

```json
"memory": {
  "layout": "home",
  "session": null,
  "topics": "topics",
  "resume": "STATUS.md",
  "context": ["topics/*/context.md"],
  "decisions": ["topics/*/decisions.md"]
}
```

| Key | `project` (default) | `home` preset | Meaning |
|---|---|---|---|
| `session` | `.memory/session.md` | `null` | The rolling log. `null` means none: no load, no handoff into it, no trim. |
| `topics` | `null` | `topics` | The folder whose subfolders are topics. `null` means no topics and no `/continue`. |
| `resume` | — | `STATUS.md` | The file inside a topic that holds its `## Resume here` block. |
| `context` | `[".memory/context.md"]` | `["topics/*/context.md"]` | Fact files (globs relative to the project root). |
| `decisions` | `[".memory/decisions.md"]` | `["topics/*/decisions.md"]` | Decision files. |

- `install --layout home` writes the preset. Any key can be changed by hand. `repair` keeps the block as it is.
- One function, `layoutOf(workspaceJson)`, returns the resolved layout. Every hook and every model-facing text takes it as an argument. Today these texts hard-code `.memory/`: `MEMORY_RULES`, `pressureNote`, `NUDGE_TEXT`, `staleText`, `preEditText` and `autoBlock`. Most of the diff is this refactor.
- With the `project` layout, the refactored texts must be identical to today's. A unit test compares them string for string.

## 4. What each memory job does, by layout

| Job | `project` (unchanged) | `home` |
|---|---|---|
| Load at start, `/clear`, `/compact` | the rules + `session.md` | the rules only (short, layout-aware). After `/compact`: also the **current topic's** resume block and this conversation's facts records (§5). |
| Handoff target (pressure note, rules) | `session.md` | the current topic's resume block |
| Facts-only record at Stop | a block in `session.md` | one record in the state file (§5) |
| PreCompact (auto) snapshot | a block in `session.md` | a record in the state file |
| Trim at Stop | `session.md` caps | none |
| Section injection by path | `.memory/context.md`, `decisions.md` | every file the `context`/`decisions` globs match (§8) |
| Decisions nudge, stale-notes ask | name `.memory/…` | name the current topic's `decisions.md`/`context.md`, or "the topic this work belongs to" when no topic is known |

**Current topic.** One per conversation, kept in the state file so it survives a process restart.
- `/continue <topic>` sets it.
- Otherwise, the first edit of a file under `topics/<t>/` sets it. A read does not.
- `/clear` resets it, because `/clear` means switching (home spec Q11). `/compact` keeps it.

## 5. Per-session state file

- **Path:** `${CW_STATE_DIR:-$XDG_STATE_HOME/claude-workspace/state}/<project key>/<session id>.json`.
  - `XDG_STATE_HOME` defaults to `~/.local/state`, the same base as the event log.
  - Project key: the root folder's basename plus the first 12 hex digits of the sha256 of its absolute path.
- **One file per session**, written whole by its own session only, so parallel sessions never race on it.
- **Contents** (no prompt text, no command text, as in the event log):
  ```json
  { "v": 1, "root": "/home/u/home", "topic": "kingpin-mcp", "pressureNoted": false,
    "records": [ { "at": "2026-12-18 14:02", "kind": "request", "topic": "kingpin-mcp", "class": "feature",
                   "title": "Add consent scope check", "files": ["topics/kingpin-mcp/specs/x.md"],
                   "check": "npm test: exit 0", "recorded": { "decisions": ["Consent scope"], "context": [] } },
                 { "at": "2026-12-18 15:40", "kind": "compact", "lastCommit": "ab12cd3 …", "dirty": 3 } ] }
  ```
  - `title` is the same redacted, 72-character request title that `session.md` stores today (`requestTitle`).
  - Records are capped at 50 per file, oldest dropped.
- **Readers:**
  - after `/compact`: this session's records since its current topic's resume block was last changed;
  - `/continue <topic>`: records for that topic from any session of this project newer than the block's `as of` date, at most 5. This catches work done after the last handoff, which is exactly the gap the home spec measured.
  - `claude-workspace usage` can show them later; not in v0.20.0.
- **Retention:** files older than 30 days are deleted at session start (at most 200 files per project).
- `CW_MEMORY_AUTOLOG=0` stops the request records, as it stops the `session.md` block today.

## 6. Resume blocks

Format: a `## Resume here` heading at the top of the topic's `STATUS.md`, through the next `## ` heading. It is replaced at each handoff (home rule 2: states are replaced).

```markdown
## Resume here (as of 2026-12-18)
- Goal: one line.
- Open question: "the question, word for word" Options: A) …; B) …   (or: none)
- Files: /abs/path/one.md; /abs/path/two.mjs
- Verified: what was run or checked, with results.
- Not verified: what was not.
- Next: the next step.
/continue kingpin-mcp
```

**Check at Stop (enforced, layout `home` only).** When a request changed a resume block, the hook checks:
- the `as of` date;
- the six field labels;
- that every path in `Files:` exists;
- the closing `/continue <topic>` line naming this topic.

A defect sends Claude back once with the list of defects. It takes the memory slot (below), and it doesn't count against the stop check's two send-backs.

**One memory ask per request.** Today the decisions nudge and the stale-notes ask already exclude each other. With the resume check, the order becomes: resume-block defects, then the decisions nudge, then stale notes. At most one is sent per request.

## 7. `/continue <topic>`

- **A skill** `skills/continue/SKILL.md` with `disable-model-invocation: true`, so only the user starts it, like `/ci`.
- **The hook does the loading, not the model.** The `skill.prompt` hook (beside `ciPrompt`) resolves the topic and appends to the prompt:
  1. the resume block, word for word;
  2. the headings of the topic's `decisions.md` (at most 30);
  3. the state-file records since the block's date (§5).

  It then sets the current topic and records a `memory` event with `action: "continue"`.
- **The skill text tells Claude:**
  - read only the files listed under `Files:`;
  - restate the open question word for word;
  - wait for the answer when there is one;
  - otherwise do the `Next:` step.
- **Topic matching:** exact name first, then a prefix, then a substring. When several topics match, it lists them and loads nothing.
- **With no argument:** it lists the topics that have a resume block, with their `as of` dates, and asks which one.
- **Edge cases:**
  - no resume block: says so, and loads `STATUS.md` up to 60 lines instead;
  - `topics: null` (project layout): one line saying this project has no topics.
- **Not a contract.** It doesn't set a request class. The next prompt is classified as usual.
- **Before building:** check on the tested Claude Code versions that `/continue` is not a built-in command (`/resume` is). If it is taken, use `/topic`.

## 8. Memory per topic

- The section format is unchanged: `## Title`, then `<!-- paths: glob, glob -->`, then the body. Section ids become `<relative file>#<title>`, so the same title in two topics stays two sections.
- **Default paths in a topic file.** A section with no `paths:` line, in a file under `topics/<t>/`, covers `topics/<t>/**`. Today such a section is never loaded. The `project` layout keeps today's rule.
- **Cross-loading.** Paths are relative to the root. A section tagged `projects/kingpin/**` in `topics/kingpin-mcp/decisions.md` loads when a kingpin file is opened. This fixes "memory misses the repos" from the home spec.
- **Pre-edit hold and injection** run over every matched file. The glob is expanded and the files parsed once per request (at `prompt.submit`) and again after a write to one of them, not on every tool call.
- **`/continue` brings only the decision headings.** Full sections still arrive by path, which keeps the always-loaded text small (home rule 6).

## 9. Context-pressure note

These changes apply to both layouts, because the repeat was a bug (the home spec counted 51 notes in one session).
- **Once per conversation**, reset by `/clear` and `/compact` (`pressureNoted` in the state file).
- **Compact or clear:**
  - "COMPACT if the next work is this same topic or task";
  - "CLEAR if it is another topic".
  - In the home layout, the reply ends with the `/continue <topic>` line the user types after `/clear`.
- **Handoff target from the layout:**
  - `project`: `session.md`, as today;
  - `home`: the current topic's resume block, plus the `NOW.md` line and the `LOG.md` line the home's own `CLAUDE.md` asks for. The plugin names neither file. The note says "and anything your CLAUDE.md asks for at a handoff".
- A user-level `context-pressure` hook still takes precedence (`hasExternalPressureHook`). The built-in note therefore stays silent in the home until D4 is carried out.

## 10. CLI: install, repair, doctor, uninstall

**`install --layout home`** (stored in `.claude/workspace.json`; `repair` keeps it):
- writes the preset (§3);
- creates no `.memory/` files and no `session.md`;
- adds allow rules to `.claude/settings.local.json` in place of `Edit(.memory/**)`:
  - `Edit(topics/**/STATUS.md)`
  - `Edit(topics/**/decisions.md)`
  - `Edit(topics/**/context.md)`

  Check the glob syntax against the permission-rule docs first.

**Merging into an existing `settings.json` (D3).** Install already keeps your keys (developer guide B2). v0.20.0 makes this a tested promise:
- An integration fixture copies the home's shape:
  - `attribution` set;
  - 21 deny rules;
  - `superpowers` and `ponytail` enabled from `cw-workspace`;
  - `extraKnownMarketplaces.cw-workspace` at `v0.19.2`;
  - a `hooks.SessionStart` command.
- After `install --layout home --marketplace …#v0.20.0`, the fixture must show:
  - every original deny rule present, in the same order;
  - `hooks` deep-equal to the original;
  - `attribution` unchanged;
  - the existing `enabledPlugins` values kept, with only `workspace-core@cw-workspace` added;
  - the marketplace `ref` re-pointed to `v0.20.0` (the one intended change to an existing key).
- Nothing is written when the JSON doesn't parse (existing behaviour).

**Bug found while designing: uninstall would remove keys it didn't add.**
- `uninstall` calls `removeMarketplaceKeys`. That deletes every `…@cw-workspace` plugin and the marketplace, whether or not they existed before install.
- In the home, it would switch off Superpowers and Ponytail, which the home had before workspace-core.
- Fix:
  - install records in the manifest which `enabledPlugins` keys, and which marketplace entry (with its old `ref`), were already present;
  - uninstall restores those and removes only what it added.
- The fixture above also runs `uninstall`. The result must equal the original file, except the key order.

**Other install flags for the home:**
- `--no-response-style`: the home `CLAUDE.md` has its own reply style.
- The `CLAUDE.md` import stays at the default. Always-loaded text is about 69 (`CLAUDE.md`) + 9 (`NOW.md`) + about 90 (workspace file) = about 170 lines, under the home's 200-line rule. `doctor` prints the size.

**`doctor`, home layout:**
- the topics folder exists;
- warns for each topic with a `STATUS.md` but no resume block;
- warns when a `.memory/session.md` exists although `session` is `null` (it is unused);
- warns when a user-level `context-pressure` hook silences the built-in note;
- the hook-error check from M1.

## 11. Rollout

1. On `home-support`: M1 (done), then layout, state file, home memory jobs, resume check, `/continue`, topic memory, pressure note, CLI.
2. Tests:
   - unit (layout, texts unchanged for `project`, resume parsing and validation, topic matching, default paths, state records);
   - engine (home layout: `session.md` never written, the Stop record lands in the state file, `/continue` injects, `/compact` restores the topic, the note fires once; `project` layout: today's 120 engine tests unchanged);
   - integration (the settings fixture through install, repair and uninstall).
3. Tag `v0.20.0` once `npm test` and `claude plugin test` pass on the lock's tested versions.
4. Home:
   ```bash
   npx -y github:Bey3fendi/claude-workspace#v0.20.0 install --yes --layout home --no-response-style --marketplace Bey3fendi/claude-workspace#v0.20.0
   ```
5. Same day (D4): delete `~/.claude/hooks/context-pressure.sh` and its `UserPromptSubmit` entry in `~/.claude/settings.json`.
   - AgentBridge then gets 0.19.2's built-in note instead. It has the same 300k threshold and still repeats on every prompt there until AgentBridge moves to v0.20.0.
6. The home's memory plan follows:
   - first resume blocks converted from AgentBridge's `session.md` (home spec Q24);
   - topic moves.
   - AgentBridge stays on 0.19.2 (Q21).
7. Live check in the home:
   - fresh session;
   - `/continue defensx-home`;
   - one edit;
   - `/compact` restores the block;
   - `/clear` and `/continue` of another topic;
   - `LOG.md` unchanged by the plugin.

## 12. Open points, settled while building

- **`/continue` is a built-in.** `claude -p "/continue"` on 2.1.352 answered "isn't available in this environment", exactly as `/resume` does, while an unknown name reaches the model. The command is **`/topic <t>`**: every `/continue` in §1–§11 reads `/topic`, including the closing line of a resume block and the skill folder (`skills/topic/`).
- **Permission globs.** `Edit(topics/**/STATUS.md)` and `Edit(topics/**/decisions.md)` in `settings.local.json` allowed `topics/a/STATUS.md` and `topics/a/deep/decisions.md`, and refused `topics/a/other.md` (live, 2.1.352). Install writes one rule per layout glob, with each `*` segment widened to `**`.
- **State-file retention.** The module-hook API has no delete. Files older than 30 days are therefore skipped when read (at most the 200 newest), not deleted. The same holds for the event log.
- **`pressureNoted`** is kept in memory, not in the state file. After a process restart (`claude --resume`) the note can come once more.
- **Adopting a marketplace.** The home already declares `cw-workspace` at `v0.19.2`, with no manifest. Install now treats a declaration it did not record as the previous source and re-points it when `--marketplace` differs.
- **One marketplace per user.** Re-pointing `cw-workspace` to `v0.20.0` reinstalls the workspace plugins of every other project that uses the name from `v0.20.0`, AgentBridge included. This conflicts with "AgentBridge stays on 0.19.2" (home spec Q21) and needs a decision before the home install (§11 step 4).
