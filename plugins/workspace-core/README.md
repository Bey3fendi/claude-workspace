# workspace-core

The core mod of claude-workspace. In Phase 1 it is a pass-through placeholder that proves the plugin loads; it changes nothing.

Phase 2 adds the evidence pipeline:
- It records documented engine events (`turn.step`, `prompt.submit`, `tool.call`, `turn.complete`, `command.run`, `state.set`) as local JSONL under `~/.local/state/claude-workspace/`. Since 0.20.1 it hooks no event an organization's security plugin skips under a Team login (`skill.prompt`, `prompt.compose`, `session.append`, `classic.*`): see `docs/v0.20.1-org-policy-design.md`.
- It shows status through `$.ui.status`.

Nothing is sent over the network.
