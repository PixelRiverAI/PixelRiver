# Host cards

One JSON file per agent host. `pixelriver capabilities --host` (and `pixelriver host`) picks the card whose `detect` clause holds
and prints one line: host, version, effort, workflows, orchestration rungs, task-list tool, parallel agents (the host's
limit: PixelRiver keeps the lower of it and `pixelriver budget`'s maxParallelAgents).

Extend without a PixelRiver update: put a card in `~/.pixelriver/hosts/` (`$PIXELRIVER_HOME/hosts/`).
- Same `id` as a card here: the keys it sets replace these (for example `{ "id": "codex", "maxParallelAgents": 2 }`).
- New `id`: a new host. It needs `id`, `name` and `detect`; everything else has a default (sequential, 4 agents).
- A card that does not validate is skipped and named in the output; the others still load. Only the keys below are
  allowed, so a misspelt key is reported rather than ignored.

A minimal card for a new host:

```json
{
  "schema": "pixelriver.host/1",
  "id": "my-host",
  "name": "My Host",
  "detect": [{ "env": "MY_HOST_SESSION" }],
  "version": [{ "env": "MY_HOST_VERSION", "match": "^(\\d+)\\.(\\d+)\\.(\\d+)" }],
  "rungs": [{ "id": "subagents", "tools": ["spawn_agent"] }, { "id": "sequential" }],
  "maxParallelAgents": 3
}
```

| Key | Meaning |
|---|---|
| `schema` | Optional; when set it must be `"pixelriver.host/1"` |
| `id` | Lowercase letters, digits and hyphens; a card with the id of one here replaces its keys |
| `name` | The host's name as the line shows it |
| `family` | The host family (`claude`, `codex`, `copilot`, `cursor`, `gemini` or a new card's own id); `--host <family>` picks a card of that family. Default: the `id` |
| `familyDefault` | `true` on the card `--host <family>` picks when several cards share the family |
| `detect` | Clauses, any one of which identifies the host: `{ "env": "NAME" }` (set and non-empty), plus optional `equals`, `match` (regex), `and` (more clauses that must hold too), `weak` (any editor terminal carries it: used only when no strong clause holds) and `priority` |
| `priority` | Higher wins when clauses of several cards hold (a clause's own `priority` overrides it) |
| `version` | A list of sources, tried in order: `[{ "env": "NAME", "match": "<regex>" }]` (the capture groups joined by dots) or `[{ "reader": "codex-package" }]` |
| `checked` | The host version PixelRiver was last checked on; the line says when the installed one is newer or older |
| `checkedAt` | The date of that check (a note for readers of the card) |
| `effort` | `env` (variables holding the session's effort), `config` (`claude-settings`, `codex-config`, `copilot-settings`), `measured` (the level PixelRiver builds were measured at, or a list of levels: `["xhigh", "high"]`), `measuredNote` (what a session at any other level, or an unreadable one, is told), `change` |
| `settings` | Which config the workflow, task-list, hook and parallel-agent checks read |
| `workflows` | `allowed`, `needs-opt-in`, `disabled`, `unavailable` or `unknown` before the settings and the recorded consent are read |
| `taskList` | A tool name, null, or `{ "tool", "maxItems", "since", "env": { "VAR": "tool" }, "config", "optInSince" }` |
| `rungs` | Strongest first: `{ "id": "workflow" \| "subagents" \| "sequential", "tools": [names], "optIn": "user" \| "none" }` |
| `maxParallelAgents` | Agents the host allows at once; PixelRiver keeps the lower of this and `pixelriver budget`'s maxParallelAgents (4 by default). A Codex agents thread limit can lower it |
| `maxParallelBySize` | For a card that reads Claude settings: the session's `workflowSizeGuideline` mapped to the agents allowed at once, each a whole number from 1 to 64 (for example `{ "small": 4, "medium": 9, "large": 20 }`); it replaces `maxParallelAgents` when the setting names one of its sizes |
| `hooks` | `{ "config": "<dotted key>", "default": true }`: whether the host runs plugin hooks |
| `preview` | A sentence (or `{ "how": "<sentence>" }`) saying how to show the running game in this host, such as the desktop app's preview tool or VS Code's Simple Browser; `pixelriver wiki note final` puts it before the background dev-server fallback. A card without one gets only the fallback |
| `optIn` | A sentence: what counts as the user's opt-in to the opt-in rungs on this host |
| `notes` | A list of sentences about the host (free text, not read as settings) |
| `sources` | A list of the documents the card's facts come from |
| `unverified` | Fields not yet confirmed on a real install; the line marks them with `?` |
| `supported` | `false` on a host PixelRiver does not support (no manifest or hook file ships for it, as for Cursor and Gemini CLI): the card only names the host, and the line says PixelRiver does not support it. Unset on the hosts PixelRiver supports |

With `--tools <names>` the agent's own tool list decides the rung, whatever the card says: a workflow tool once
workflows are allowed, else a spawn or subagent tool, else a workflow tool after the user agrees, else sequential.
