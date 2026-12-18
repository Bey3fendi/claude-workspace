# claude-workspace: developer guide

A practical playbook for using claude-workspace 0.20.1 in a new project (Section A), in an existing one (Section B), or in a home that holds several topics (Section D, new in 0.20.0). Everything here was run on WSL2 against 0.12.0 plus the fixes released as 0.19.2, with Claude Code 2.1.317 (see `WORKSPACE_TEST_REPORT.md`). Steps that were not run are marked **(not validated)**.

**What you get:** pinned Superpowers and Ponytail plugins, plus `workspace-core`. workspace-core adds:
- workflow contracts and a root-cause gate;
- md-memory in `.memory/` and a context-pressure note;
- `/explain` and `/ci`;
- a cap that holds every subagent to Opus 5.5 at high effort;
- an engine-verified footer under each answer.

It also adds a managed `CLAUDE.md` import that brings in the vendored Karpathy guidelines.

---

## Section A: a new project

### A1. Prerequisites

| Need | Check |
|---|---|
| Linux, WSL2 or a Linux devcontainer (native Windows is not supported) | `uname -a` |
| Node ≥ 22.13 | `node -v` (older versions are refused with a message; Node < 14 crashes before it can print one) |
| Claude Code ≥ 2.1.290, signed in | `claude --version` |
| git | `git --version` |

### A2. Create the project and install

```bash
mkdir my-app && cd my-app
git init && git commit --allow-empty -m init      # install refuses to overwrite uncommitted files, so start clean
npx -y github:Bey3fendi/claude-workspace#v0.20.1 install --yes --marketplace Bey3fendi/claude-workspace#v0.20.1
```

Use the same tag in both places. `--marketplace` writes a GitHub source into `.claude/settings.json`, so teammates who clone the repo get the same pinned plugins. Without it, the file stores the absolute path of the CLI's checkout, which is fine only for a solo setup.

**Expected:** about 13 `+` lines and `doctor: all required checks passed`.

### A3. What was created (commit it)

| Path | Commit? | Purpose |
|---|---|---|
| `.claude/settings.json` | yes | enables the 3 plugins, declares the marketplace, 1 deny rule |
| `.claude/workspace.json` | yes | marker (version, CLAUDE.md target) |
| `CLAUDE.md` | yes | 3-line managed block importing the file below |
| `.claude/workspace/CLAUDE.workspace.md` | yes | the workspace rules plus the Karpathy guidelines (about 80 lines, owned by the workspace: don't edit it) |
| `.memory/session.md`, `context.md`, `decisions.md` | yes | project memory (plain Markdown) |
| `.gitignore` block | yes | ignores `.claude/workspace/*` except the file above, `.claude/settings.local.json` and `.explain/` |
| `.claude/settings.local.json` | no (ignored) | allow rules `Edit(.memory/**)` and `Edit(.explain/**)` |

```bash
git add -A && git commit -m "Add claude-workspace"
npx -y github:Bey3fendi/claude-workspace#v0.20.1 doctor     # exit 0 = healthy
```

### A4. Daily workflow

Start `claude` in the project folder and work normally. The behaviours below were all observed live.

| You do | The workspace does |
|---|---|
| Ask for a feature ("Add a bulk discount…") | attaches a contract; Claude loads `superpowers:brainstorming` and asks before coding |
| Report a failing test ("The test X fails. Fix it.") | attaches a contract; Claude loads `superpowers:systematic-debugging`; the first source edit is held until Claude states a root cause (edits sent together count as one hold) |
| Pass on reviewer feedback ("the review is done, check it, fix or justify") | attaches a contract; Claude loads `superpowers:receiving-code-review` and checks each finding against the code |
| Ask a question, or paste output with "here is the output" | no contract: questions and pasted text are not read as a task |
| Start or resume a session, or run `/clear` or `/compact` | `.memory/session.md` is loaded; sections of `context.md` and `decisions.md` tagged `<!-- paths: src/** -->` are injected when a matching file is touched |
| Work for a long time (more than 300K tokens of context) | Claude is told to recommend CLEAR or COMPACT and to write a handoff to `session.md` first |
| Execute a written plan | Native mode: tasks run inline, then one review. `subagent-driven-development` is denied **(not re-validated in this run)** |
| Any subagent (including the final reviewer) | runs on at most Opus 5.5 at `high` effort; Fable and `xhigh`/`max` are lowered |
| `/explain` | writes `.explain/units/u-NNNN.md` from a record captured by code (diff, commands and exit codes) and shows you the "In short" part |
| `/explain HEAD` (or any commit) | the same for a commit; the footer suggests it after Claude commits |
| `/ci` (or `/ci <run id>`, `/ci <PR number>`) | checks the branch's latest CI run with `gh`, reproduces the failing step locally from `.github/workflows/`, root-causes and fixes it as a debug request; never commits or pushes **(live: log_daemon, Haiku)** |

Read the **footer** under each answer ("Verified by engine: …"). It lists what really loaded, holds and checks, and flags claims the model made that no engine event backs up. A skill loaded in an earlier request of the same conversation shows as "loaded earlier this session (#n)" (until `/clear` or compaction), not as unbacked.

Two more footer lines can appear. `workspace-core: 1 hook error (prompt.submit)` means a workspace-core hook failed in that request: the request went on without it (fail open), and `claude-workspace usage` shows which part failed and why; `doctor` warns about it until a clean session. `workspace-core: stop check: npm test · edit check: … (from .claude/workspace.json, run with sh -c)` shows once per session which check commands will run, because they come from a committed file and run through the shell.

**Memory etiquette:** keep `session.md` short (it is capped at 150 lines; the oldest blocks are dropped). Most of it fills itself: a request that changes files and leaves no block gets a facts-only one from the workspace, and a designed change is asked once to record its decisions. Claude's own blocks are better (only Claude knows the next step), so ask for a handoff before you stop. Put durable facts in `context.md` and choices in `decisions.md`, each section with a `<!-- paths: … -->` tag, or it is never loaded.

### A5. Test, debug, deliver

- Run your project's own test command as usual. Explain counts a test run only if it happened after the last edit, and it flags piped commands (`npm test | tail`), whose exit code belongs to the last stage.
- Before a PR: `/explain HEAD`, then read `.explain/units/…`. A failed check shows in the footer, for example `explain u-0002: 6/8 checks (failed: coverage)`.
- `npx -y github:Bey3fendi/claude-workspace#v0.20.1 usage` replays the engine evidence of the latest session.

### A6. Troubleshooting

| Symptom | Fix |
|---|---|
| `doctor` shows `x` or `!` | `npx -y github:Bey3fendi/claude-workspace#v0.20.1 repair` (restores memory files, allow rules, the owned file and the pins) |
| install: "uncommitted changes in files the workspace would modify" | commit or stash them, or add `--allow-dirty` (your text is kept and backed up) |
| install: "… is not valid JSON" | fix the JSON in `.claude/settings.json` or `settings.local.json` (nothing is written until it parses) |
| install: "line N: …" about CLAUDE.md markers | repair or delete the half-written `claude-workspace (managed)` block |
| Claude asks before every `.memory/` or `/explain` write | `.claude/settings.local.json` is missing its rules: run `repair` |
| No context-pressure note | expected if you have a user-level `context-pressure` hook: yours takes precedence |
| Switch something off | set an environment variable before starting `claude` (all of them: Section C2) |

### A7. Do and don't

- **Do** commit `.claude/settings.json`, `CLAUDE.md`, `.claude/workspace/CLAUDE.workspace.md` and `.memory/`.
- **Do** pin a tag in `--marketplace`, and use the same tag for every command.
- **Don't** edit `CLAUDE.workspace.md`: `repair` rewrites it. Put your rules in `CLAUDE.md` outside the managed block.
- **Don't** commit `.claude/settings.local.json` or `.explain/`. They are per-developer.

---

## Section B: an existing project

The workflow is the same as in Section A. What differs is safety: the workspace has to fit around files you already have.

### B1. Assess first

```bash
git status                      # must be clean for the files the workspace touches
ls CLAUDE.md CLAUDE.local.md .claude/settings.json .claude/settings.local.json .gitignore 2>/dev/null
claude plugin list              # a plugin with the same name installed at user scope blocks install (doctor names it)
```

Decide where the import goes:

| You want | Flag |
|---|---|
| shared with the team (default) | none (`CLAUDE.md`) |
| only on your machine | `--claude-md=local` (`CLAUDE.local.md`, not committed) |
| leave your CLAUDE.md alone | `--no-claude-md`, then add `@.claude/workspace/CLAUDE.workspace.md` to it yourself |

### B2. Install

```bash
git switch -c add-claude-workspace       # optional: review the diff before merging
npx -y github:Bey3fendi/claude-workspace#v0.20.1 install --yes --marketplace Bey3fendi/claude-workspace#v0.20.1
git diff                                  # review
```

Verified guarantees:
- Your `CLAUDE.md` text (including CRLF line endings) is kept, and the block is appended after it.
- Your keys in `settings.json` (`model`, `permissions`, `hooks`, …) and in `settings.local.json` stay, with the workspace keys added.
- Your `.gitignore` lines stay, with the managed block appended.
- Source files are never touched. Existing `.memory/` files are never overwritten.
- Paths with spaces work.

### B3. Fit it to your tools

- **Your own `CLAUDE.md` rules** stay in force. The workspace file is imported alongside them.
- **Your own hooks** in `settings.json` are kept. A user-level `context-pressure` hook replaces the built-in note.
- **A memory plugin you already use** (claude-mem): doctor warns. The project switches it off so that two memory systems never run together. `remove-claude-mem` removes it for the user **(not validated: changes user-level state)**.
- **Devcontainer:** add the feature to `.devcontainer/devcontainer.json`. The live test used the feature from a local folder; the GHCR copy was published but not exercised **(not validated)**:
  ```json
  "features": { "ghcr.io/bey3fendi/claude-workspace/claude-workspace:0": { "marketplace": "Bey3fendi/claude-workspace#v0.20.1" } }
  ```

### B4. Validate the integration

```bash
npx -y github:Bey3fendi/claude-workspace#v0.20.1 doctor      # exit 0
claude -p "What is the next step in the project session log?"   # md-memory is loaded (once you have written a block)
```

Then make one real change with Claude and confirm that the footer appears under the answer.

### B5. Keep going, update, roll back

```bash
# update to a newer release (moves the marketplace, adds new rules, keeps your files)
npx -y github:Bey3fendi/claude-workspace#<new-tag> repair --marketplace Bey3fendi/claude-workspace#<new-tag>
# see the exact way back
npx -y github:Bey3fendi/claude-workspace#<new-tag> rollback
# remove everything the workspace added (your notes in .memory/ and .explain/ are kept)
npx -y github:Bey3fendi/claude-workspace#<tag> uninstall
```

Verified:
- 0.11.0 → 0.12.0 → back to 0.11.0, with doctor OK at each step.
- `uninstall` restores untouched files byte-for-byte.
- On edited files, uninstall removes only the workspace's keys and block.
- Uninstalling one project never affects another project on the same machine.

### B6. Mistakes to avoid

| Mistake | Effect | Instead |
|---|---|---|
| installing on a dirty tree with `--allow-dirty` by reflex | your uncommitted text ends up mixed with the install diff | commit first |
| different tags in `npx …#tag` and `--marketplace …#tag` | the plugins come from a different release than the CLI that installed them (not tested) | use one tag |
| no `--marketplace` in a team repo | `settings.json` holds your local path | always pass `--marketplace owner/repo#tag` |
| expecting `/explain` to prove correctness | its checks prove citations and recorded commands, not the reasoning | read the "Not done / not tested" section |
| re-pointing back and forth | `settings.json` key order changes (content is the same) | commit after each re-point, or ignore the diff |

---

## Section C: every flag and switch

"Tested" says how each item was checked: **live** (a real run in this test round), **auto** (the automated npm or engine tests), or **no** (not validated).

### C1. CLI options

Use them with the CLI, e.g. `npx -y github:Bey3fendi/claude-workspace#v0.20.1 <command> [options]`, or `node <checkout>/cli/bin/claude-workspace.mjs <command> [options]`.

| Option | Used by | Effect | Tested |
|---|---|---|---|
| `--project <dir>` | every command | the project folder (default: the current directory); a missing folder is an error | live |
| `--marketplace <src>` | `install`, `repair` | the marketplace written to `.claude/settings.json`: `owner/repo#tag`, a git or https URL, or a local path (default: the CLI's own checkout). On `repair`, a different source re-points the project (update or rollback) | live (`owner/repo#tag`, default path); URL form: no |
| `--yes`, `-y` | `install`, `remove-claude-mem` | answer yes to confirmations | live (`install`) |
| `--allow-dirty` | `install`, `repair` | proceed although files the workspace touches have uncommitted changes; a byte-exact backup is still taken | live |
| `--claude-md=project` / `--claude-md project` | `install`, `repair` | put the import block in `CLAUDE.md` (the default); also moves it back from `CLAUDE.local.md` | live |
| `--claude-md=local` / `--claude-md local` | `install`, `repair` | put the import block in `CLAUDE.local.md` (not committed); `repair` keeps the choice | live |
| `--no-claude-md` | `install`, `repair` | leave `CLAUDE.md` alone; the workspace file is still written, and doctor reminds you to import it | live |
| `--layout home` / `--layout project` | `install`, `repair` | the memory layout (Section D): `home` writes the preset into `memory` of `.claude/workspace.json` (no `session.md`, topics under `topics/<t>/`, topic allow rules, no `.memory/` files); `project` goes back to `.memory/`; `repair` keeps the block, including keys you edited | auto |
| `--no-response-style` / `--response-style` | `install`, `repair` | leave out / put back the ADHD-friendly response style section of the workspace file (on by default); `repair` keeps the choice | auto |
| `--claude-attribution` / `--no-claude-attribution` | `install`, `repair` | keep / remove Claude's own credit lines. Default: `attribution` empty in `.claude/settings.json` (no co-author trailer in commits, no "Generated with" line in PRs) plus a workspace-file rule for MRs, reviews, issues and release notes; a value you set is left alone; `repair` keeps the choice | auto |
| `--stop-check <cmd>` / `--no-stop-check` | `install`, `repair` | run `<cmd>` at the end of a request that changed code and ran no passing check after its last edit; a failure sends Claude back (twice at most). Stored in `.claude/workspace.json` (`checks.stop`), kept by `repair` | auto |
| `--edit-check <cmd>` / `--no-edit-check` | `install`, `repair` | run `<cmd>` after each code edit, `{file}` = the edited file (quoted); a failure is added next to the edit. `checks.edit` in `.claude/workspace.json` | auto |
| `--trust-remote` / `--no-trust-remote` | `install`, `repair` | add (remove) `Source control: <origin> (this project's repo)` in `autoMode.environment` of `~/.claude/settings.json`; recorded in the manifest, removed by `uninstall` | auto |
| `--no-safety-denies` / `--safety-denies` | `install`, `repair` | leave out / put back the safety deny rules (`policies/safety-denies.json`: force-push, `reset --hard`, `git clean -f`, `.env` and key files; on by default); `repair` keeps the choice | auto |
| `--session <id>` | `usage` | show one session (an id or a prefix) instead of the latest | no |
| `--json` | every command | print one JSON document (`changes`, `warnings`, `failures`, `ok`) instead of lines | auto |
| `--version`, `-v` | (no command) | print the workspace version (0.12.0 printed the help text instead; fixed in 0.12.1) | live (after the fix) |
| `--help`, `-h` | (no command) | print commands and options | live |
| `--no-claude-mem`, `--remove-claude-mem`, `--no-fix` | – | accepted and ignored since 0.8.0, so older scripts keep working | no |

Commands: `install`, `doctor`, `repair`, `uninstall`, `usage`, `canary`, `rollback`, `remove-claude-mem` (Section A and B show each in use; `remove-claude-mem` was not validated).

Exit codes (live):
- `0`: success.
- `1`: a check or step failed (doctor failures, refusals such as a dirty tree or invalid JSON, nothing to uninstall, an unknown command).
- `2`: an option error (unknown option, a bad `--claude-md` value, an option missing its value) or no command at all.

### C2. Session switches (workspace-core)

Set these in the shell that starts `claude` (e.g. `CW_GATES=0 claude`). Each takes effect for that session. Setting them in the `env` key of `settings.json` was not validated.

| Variable | Default | Effect | Tested |
|---|---|---|---|
| `CW_OFF=1` | off | workspace-core inert for the session (demos, product runs): nothing added, held, trimmed or shown; the local event log still records (`session.start` carries `off: true`); the subagent cap stays. To turn all three plugins off, use `claude --settings '{"enabledPlugins":{…:false}}'` (README) | auto, live |
| `CW_PONYTAIL=0` | on | the workspace stops driving Ponytail: no repeated rule, no Ponytail skills in review contracts, no closing-line ask (Ponytail's own hooks still run) | auto |
| `CW_PONYTAIL_CLOSE=0` | on | no closing-line ask after a request that changed code | auto |
| `CW_CONTRACTS=0` | on | no workflow contracts, and so no compaction restore | no |
| `CW_GATES=0` | on | no root-cause gate in debug requests | no |
| `CW_CONTEXT_PRESSURE=0` | on | no context-pressure note | no |
| `CW_CONTEXT_PRESSURE_TOKENS=<n>` | 300000 | the context size (tokens) at which the pressure note is attached; `CONTEXT_PRESSURE_TOKENS` is read when this is unset | live (1000) |
| `CW_LISTING_TRIM=0` | on | keep denied skills in the skill listing Claude sees | no |
| `CW_MEMORY=0` | on | no md-memory: nothing is loaded, injected, snapshotted or trimmed | auto |
| `CW_MEMORY_MAX_LINES=<n>` | 150 | the `session.md` cap (the oldest blocks are dropped); `MD_MEMORY_MAX_LINES` is read when this is unset | auto |
| `CW_MEMORY_MAX_CHARS=<n>` | 12000 | the `session.md` character cap, checked with the line cap (values below 1000 are ignored) | auto |
| `CW_MEMORY_PREEDIT=0` | on | notes for a file arrive only with a read; the first edit of a file with unseen notes is no longer held | live |
| `CW_MEMORY_AUTOLOG=0` | on | no facts-only `session.md` block at the end of a request that changed files | live |
| `CW_MEMORY_NUDGE=0` | on | no end-of-request request to record the decisions of a designed change | live |
| `CW_MEMORY_STALE=0` | on | no end-of-request question when a request changed files a `context.md` section covers and left the section as it was | live |
| `CW_EXPLAIN=0` | on | no Explain: no command capture, and `/explain` writes nothing | auto |
| `CW_EXPLAIN_WORDS=<n>` | 300 | the `/explain` word budget outside `<details>` (100–2000; other values fall back to 300) | auto |
| `CW_SUBAGENT_CAP=0` | on | no subagent cap: subagents may run on Fable or at `xhigh`/`max` effort | auto |
| `CW_CHECKS=0` | on | the configured stop check and edit check do not run | auto |
| `CW_FOLLOW_UP=0` | on | short confirmations ("yes do it", "ok go ahead") after a code-changing request no longer continue its contract | auto |
| `CW_BASH_EDITS=0` | on | no git snapshots around Bash commands that may write; files changed by a script are not counted as edits (Ponytail, memory log, footer check note) | auto |
| `CW_SAFETY=0` | on | no Bash safety check (force-push, `reset --hard`, `git clean -f`, `rm -rf` on `/`/`~`/`.`, reads of `.env` and key files); the deny rules still apply. Stays on under `CW_OFF=1` | auto |
| `CW_PLAN_EXECUTION=0` | on | no plan-execution note (subagent mode stays denied; remove its rule in `policies/skill-denies.json` to allow it) | auto |
| `CW_STATE_DIR=<dir>` | `$XDG_STATE_HOME/claude-workspace/state`, else `~/.local/state/claude-workspace/state` | home layout: where each session's state file (current topic, facts records) is written; `/topic` reads every session's file there | auto |
| `CW_EVENTS_DIR=<dir>` | `$XDG_STATE_HOME/claude-workspace/events`, else `~/.local/state/claude-workspace/events` | where workspace-core writes its local event log; `usage` reads the same variable | live |

A user-level hook whose command contains `context-pressure` (e.g. `~/.claude/hooks/context-pressure.sh`) takes precedence over the built-in note (live).

### C3. CLI environment (advanced)

| Variable | Default | Effect | Tested |
|---|---|---|---|
| `CLAUDE_CONFIG_DIR` | `~/.claude` | the Claude Code config the CLI reads and changes (plugin registry, marketplaces); point it at a scratch folder to try the workspace in isolation | live |
| `XDG_STATE_HOME` | `~/.local/state` | base folder for the CLI's state and the default event log | no |
| `CW_MANAGED_SETTINGS_DIR` | `/etc/claude-code` (macOS: `/Library/Application Support/ClaudeCode`) | where managed (organization) settings are looked for when checking for duplicate plugins | auto |
| `CW_CLAUDE_BIN`, `CW_NPX_BIN` | `claude`, `npx` | the binaries the CLI runs (the test suite points them at fakes) | auto |

When `ANTHROPIC_BASE_URL` is set, `install` warns that a proxy may already route models (this is a check, not a switch).

### C4. Devcontainer feature options

Set them in `.devcontainer/devcontainer.json` under the feature, e.g. `{ "marketplace": "Bey3fendi/claude-workspace#v0.20.1", "installOnCreate": true }`.

| Option | Default | Effect | Tested |
|---|---|---|---|
| `source` | `bundled` | where the CLI comes from: the copy packaged with the feature, or an npx spec such as `github:Bey3fendi/claude-workspace#v0.20.1` | live (default) |
| `marketplace` | empty | the marketplace written to the project's `.claude/settings.json`; set it for a team repo (empty means a container-only path) | live (default) |
| `installClaudeCode` | `true` | install Claude Code with the native installer when `claude` is not on PATH | live (default) |
| `claudeCodeVersion` | `tested` | `tested` (the version in the lock), `latest`, or an exact version | live (default: 2.1.317) |
| `installOnCreate` | `true` | run `claude-workspace install` on the workspace folder when the container is created; `false` installs only the CLI | live (default) |

---

## Section D: a home with several topics (0.20.0)

A home is one folder for a whole area of work: its topics, its notes and the repos it touches (for example `~/work` with `topics/` and `projects/`). The home layout replaces `session.md` with one state per topic. **(Engine and integration tests only; the first live run is in the home itself.)**

### D1. Install

```bash
cd ~/work && git status                     # clean
npx -y github:Bey3fendi/claude-workspace#v0.20.1 install --yes --layout home --no-response-style --marketplace Bey3fendi/claude-workspace#v0.20.1
```

- **Your `.claude/settings.json` is merged, never replaced.** Your deny rules keep their order, your hooks and `attribution` stay, and plugins you enabled from the same marketplace stay enabled.
- **A marketplace declared before** (for example by hand, at an older tag) is re-pointed to the one you pass.
- **One marketplace per user.** Claude Code keeps one registry entry per marketplace name. Re-pointing it reinstalls the workspace plugins of every other project that uses the same name from the new source. Install says which projects it touched.
- `uninstall` keeps the plugins and the marketplace the folder had before the first install.
- `--no-response-style` when your own `CLAUDE.md` already sets a reply style.

### D2. The layout

```
topics/<topic>/STATUS.md      "## Resume here (as of YYYY-MM-DD)" block on top, the rest is yours
topics/<topic>/decisions.md   decisions with reasons ("## " sections)
topics/<topic>/context.md     durable facts ("## " sections)
```

- A section without `<!-- paths: … -->` covers its topic's folder. Tag it (`<!-- paths: projects/kingpin/** -->`) to load it when Claude touches a repo file.
- The keys live in `.claude/workspace.json` → `memory` (`topics`, `resume`, `context`, `decisions`); change them by hand if your folders differ.

### D3. Daily use

| You do | The workspace does |
|---|---|
| `/topic kingpin` (part of a name is enough; none lists the topics) | loads the topic's resume block, its decision titles and the changes recorded since the block's date (every session), and makes it the conversation's topic; you see one line, Claude reads the rest and starts on it (under `claude -p`: send a message) |
| Edit a file under `topics/<t>/` with no topic set | that topic becomes the current one |
| A request that changes files | a facts-only record (title, files, last check, sections added) goes to the session's state file in `~/.local/state/claude-workspace/state/`; nothing is written into the home |
| Claude changes a resume block | at the end of the answer the workspace checks the date, the six fields, the `/topic <t>` line and that every file exists; a gap sends Claude back once (a queued follow-up) |
| Context over 300K | one note per conversation: write the handoff into the resume block, then COMPACT to continue the same topic, or CLEAR and type `/topic <other>` |
| `/compact` | the current topic's block and this conversation's records come back with the next prompt |
| `/clear` | a new conversation with no topic: type `/topic <t>` |

### D4. Two logins, one home (0.20.1)

The same home works under a personal login and a Team or Enterprise one. A Team organization's security plugin skips user plugins' hooks on some events (`skill.prompt`, `session.append`, `classic.*`, …); since 0.20.1 workspace-core uses none of them for a feature, so `/topic`, the memory rules, the checks and the follow-ups behave the same on both. See README → *Organization accounts*. To keep two logins side by side, give the second one its own `CLAUDE_CONFIG_DIR` (for example `~/.claude-personal`); the project's `.claude/` and the workspace's state folder are shared, so a topic picked up under one login resumes under the other.

### D5. Doctor

`doctor` reports the topic count, topics whose `STATUS.md` has no resume block, an unused `.memory/session.md`, the topic allow rules, and a user-level `context-pressure` hook (it silences the built-in note).
