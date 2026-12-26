# Codex: the host-only names, and working without approval stops

The shared skill text says "your host's skill tool", "a subagent tool". This page maps those to Codex, and says
what its sandbox blocks: each blocked command you send again for approval can stop the build until the user is back.

## Names

- Skills: open the skill's SKILL.md (listed as `pixelriver:<name>`). Questions: `request_user_input`, where listed.
- Helpers: `spawn_agent`, at most 4 at once; wait with `wait_agent` and a timeout, never by ending the turn. A judge or a
  player starts with `fork_turns="none"`, so it knows nothing of your chat.
- Studio: the gateway tools `studio_open` and `studio_reply`; keys and paid calls: `keys_add`, `service_http`
  (`pixelriver-services`, Under Codex).

## Who answers an approval

- "Ask for approval" (the CLI's default) waits for the user, however long they are away. "Approve for me" has Codex's own
  reviewer answer. The user switches with `/permissions` (in the app: the menu under the message box). A running task keeps
  the setting it started with: the switch works from their next message, so they press Esc, switch and send "continue".
- For every new session: `approval_policy = "on-request"` and `approvals_reviewer = "auto_review"` at the top of
  `~/.codex/config.toml`, above the first `[section]`. It is the user's file: change it only with their yes.
- **Any other build:** a hook has you tell them about the switch once per game. Never bring it up again.
- **Before a hands-off build** (`handsOff=true`) tell them this in one line. PixelRiver shows it too, once a session.
- **While they are away** from a hands-off build (no message for 5 minutes), PixelRiver turns down a request only they could
  answer, so the build goes on. Do not ask again: do it inside the sandbox, or leave it and note it. Their next message
  brings back what was turned down: tell them, and ask again for what the build still needs.

## What needs no approval

| Instead of | Do |
|---|---|
| `npm install` (npm's cache is outside the sandbox) | `npm install --cache .pixelriver/npm-cache`, where the sandbox has network; with none, ask once for all the packages |
| `git add`, then `git commit`, per helper or per file | Git's folder is closed to the sandbox, so each call asks. Helpers leave git alone; stage and commit in one command, at the points `pixelriver guide commits` names |
| looking a process up (`Get-CimInstance`, `Get-Process` by command line) to stop it | stop what you started through its own session; keep that session's id. Lost it? Use another port and go on |
| `pixelriver home` | `studio_open` |

`pixelriver play` asks: it opens a window for the user, so never start one in a hands-off build.
