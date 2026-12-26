# Known limitations

What PixelRiver does not catch or does not do yet, and what to do about it. None of these lets a key go
somewhere the card does not allow; most are messages, edge cases or things you must check yourself.

## The Codex gateway (`service_http`)

- **Each `service_http` call asks the user** (the plugin sets Codex's `default_tools_approval_mode` to `writes`).
  When the clicks wear on the user, the guide's setting stops the prompt for `service_http` alone:
  `[plugins."pixelriver@pixelriver".mcp_servers.pixelriver.tools.service_http]` with `approval_mode = "approve"` in
  `~/.codex/config.toml`, then a Codex restart. Offer it only once each paid service has a `budget` allowance, since the
  budget is then the only limit before the vendor's balance. It is the user's config: change it only with their yes.
- **`studio_open` opens the browser itself on Windows only,** for the reason `keys_add` does (below): the page
  address travels on the browser launch's command line. Elsewhere it answers `needs-user`: run `pixelriver home`
  with the user's approval. Keys that live only in an environment variable are missing from a Studio it started.
  Codex stops what its gateway started when the session ends, so that Studio closes too; call it again to reopen.
- **No gateway tool for `pixelriver play` or `playtest`:** they build the game with its own Vite config, which would
  run the game's code outside the sandbox. Codex asks for those.
- **PixelRiver's own folder (`$PIXELRIVER_HOME`) stays closed to Codex's commands.** It holds the user's approvals and the
  launcher that runs outside the sandbox. A command that needs it says `home-closed` with what to do. When Codex's
  `writable_roots` opens it, session start and `pixelriver capabilities` say so: tell the user and suggest removing
  that entry. Only `config.toml`'s `sandbox_workspace_write` is read, not a permission profile or a command-line setting.
- **URL gate scope.** Only `http(s)://` URLs are checked in a request. Other schemes (`ftp:`,
  `file:`, `mailto:`) and bare host names are not candidates, and **headers are not scanned**.
  Never put an outside address in a header or a non-http URL to get around the gate.
- **False positives you may hit:** `//` comments, `HTTP:` in prose, regexes, `//` inside a path,
  and a card URL directly followed by `,` `)` or `"` are refused as URL-like text. Rephrase the
  text, or send the request from a shell with network access after the user approves.
- A raw `;` in a query or form value is refused, and the message does not say why: encode it as
  `%3B` (or pass it in `query`).
- **`keys_add` on Windows** opens the key page in the user's default browser itself, for an
  approved card only (that page never approves a card), and never returns its address; `keys_wait`
  reports the outcome. The address travels only on the browser launch's command line
  (`explorer.exe <url>`), which the Codex sandbox on Windows was verified unable to read
  (2026-10-14). On macOS and Linux (where the sandbox's view of other processes is not verified
  yet), for a card the user has not approved, or when no browser opens, it answers `needs-user`
  with the absolute `keys add` command the user runs in a terminal outside Codex (not with Codex's
  `!` prefix; any folder works). An unreviewed card is approved on that command's page, or with the
  absolute `services approve` command `services_status` shows.
- **Relayed commands are absolute** (`"<node>" "<PIXELRIVER_HOME>/bin/pixelriver.mjs" …`): `pixelriver` is not on the
  user's PATH, and Command Prompt looks a bare name up in the current folder first, where a
  sandboxed agent could plant `pixelriver.cmd` or `node.cmd`. On Windows the command comes in a
  PowerShell form (`& '…' '…' …`) and a Command Prompt form (`"…" "…" …`; left out, with a note,
  when a path holds `%`, `!` or `"`). Paths are shown verbatim. A path with a control or format
  character gets no command (the error says why), and `services add` and `keys import` refuse to
  run there before writing anything.
- **`PIXELRIVER_HOME` inside the project or the session workspace:** the launcher a relayed command runs
  would be a file the agent can change, so the gateway refuses to relay (`home-inside-project`) and
  the CLI adds a warning. Set `PIXELRIVER_HOME` to a folder outside your projects.
- The `pixelriver.cmd` shim next to the launcher never takes `node` from the current folder, but Command
  Prompt still looks `pixelriver` itself up in the current folder first (unless
  `NoDefaultCurrentDirectoryInExePath` is set): in a folder you do not trust, run PixelRiver from
  PowerShell or with the long form (`"<node>" "<PIXELRIVER_HOME>/bin/pixelriver.mjs" …`). Relayed commands
  never use the shim.
- A key that lives only in an environment variable does not reach the gateway (its config
  forwards only `PIXELRIVER_HOME` and, for an unattended run, `PIXELRIVER_UNATTENDED` and `CI`).

## Keys and the vault

- **Per-home key store names.** Keys of the default home (`~/.pixelriver`) are stored as
  `pixelriver:<credential>:<field>`; any other `PIXELRIVER_HOME` uses `pixelriver:<tag>:<credential>:<field>`.
  Keys a pre-release build stored for a non-default home (under plain names) are not found there:
  add them again (`pixelriver keys add <name>`). `pixelriver keys doctor` shows the names in use.
- The default home is found from `HOME`/`USERPROFILE`: a run that redirects them must also set
  `PIXELRIVER_HOME`, or it shares the default home's key store entries.
- **Pages are pinned to their card.** A key or approval page acts only on the card it was opened
  for. If a field the approval covers (hosts, headers, check and balance requests, key link, MCP,
  detection) changes while the page is open, the page shows `card-changed` instead of the form, and
  a submit is refused: the page ends and nothing is sent, stored or approved. Other edits to the card
  file do not end it. Run the command again (and find out why the card changed).
- **The page token.** A page's address holds a one-time token. It goes only to the browser and to
  the terminal of the command that opened the page (never back to the agent when the Codex gateway
  opened it); the ticket in `$PIXELRIVER_HOME/pending` holds its SHA-256, never the token (an eval or test
  run with a test key store also writes the address there, for its scripted user). **First-load
  binding:** the first load of the address swaps the token for a session cookie (HttpOnly,
  SameSite=Lax, scoped to the page's own random path) and moves to an address without the token;
  every later request (the form, the submit, a bake-off's files) needs that cookie, and a second
  load of the address shows "This page was opened somewhere else" instead of the form (the
  ticket counts it as `reopened`; every wait says so). The owner's pages (a game's Home page, with its look reviews and bake-off picks, and the playtest window) are no consent gate: their address opens in more than one browser (up to 8 sessions, the
  one used least recently giving way), so the same link works again, and only a request without a
  session counts as `reopened`. The page's last answer removes the cookie. The next server of a playtest session goes on
  with its open windows: for that its ticket also holds SHA-256 hashes of their addresses, links and game cookies. An
  open window sends nothing until that server has proved itself, and then gets a new session, so a program that held the
  port in between has seen nothing that opens the window. A link does open it for as long as the session goes on: one
  followed while another user's program holds the port hands that program the window. So does a game that loads one of
  its own files at that moment: the game goes on in the window while its server is away, and its loads ask for no proof.
  Copies of a single-use address that remain while the page is open (the browser launch's command
  line, which a browser that launch started keeps for as long as it runs, and the history) open
  nothing once the user's browser has loaded the page. A process that loads a copy first wins the
  page; the user then sees "This page was opened somewhere else" and starts a new one. A browser that blocks cookies for 127.0.0.1
  shows that message too: allow cookies for it. And for an agent that is not sandboxed and
  runs as the user (Claude Code), the page is a consent gate, not a security boundary: such an agent
  can read the terminal output, drive the browser or write the key store itself. The page keeps an
  honest agent from handling keys; it does not stop a hostile one.
- **Review feedback.** If a page says “Received.” or “Waiting for PixelRiver…”, keep the tab open.
  Use `pixelriver bakeoff wait` for picks. For look reviews, check Studio before retrying a lost
  response. Use `pixelriver targets wait` for sent feedback. Only the owner decides whether to
  replace older sends.
- **The test keystore** (`PIXELRIVER_TEST=1` plus `PIXELRIVER_TEST_KEYSTORE=memory:<file>`) is a plain JSON
  file, for tests only. Concurrent processes can lose each other's writes (no lock), and a
  hard-killed test run leaves its file behind (keep real keys out of it: give them an env source).
  It is refused for the default home (`~/.pixelriver`): set `PIXELRIVER_HOME` to a test folder.
- On macOS a key with non-ASCII characters may read back hex-encoded from the Keychain (not
  verified); keys are ASCII in practice. The store check only sees that `/usr/bin/security` exists: a locked
  keychain shows when a key is saved.
- **A key read from a command** (a secret manager CLI) is kept in memory for 5 minutes per process, so a rotated
  key reaches a long-running process (the MCP gateway) up to 5 minutes late.
- **On Windows** a key goes to Credential Manager through Windows PowerShell 5.1 on stdin and never passes through a
  cmdlet (module logging records cmdlet parameters). **On Linux** `secret-tool`, `wl-paste`, `xclip` and the
  `xdg-open` that opens the key and approval pages are the ones found on PATH outside the project folder, and so is the
  program a `keys source --command` credential names by a bare name, on every system; a copy only inside the project is
  not used.
- A project's `pixelriver/project.json` (`services.<id>.credential`) picks which of your credentials for
  that provider is billed (for example `openai-work` over `openai`). Check it in a cloned project.
- **A cloned or copied project brings no yes.** `handsOff` / `control=hands-off`, `hooks.keepGoing`,
  `services.paid=approved`, a `services.<id>.allowance` budget, `orchestration.consent` and `orchestration.size=large` in
  its `project.json` are the team's intent only, and so is a pick (`aspects`, `services.imageProvider`) where it lets a
  service be paid: until `pixelriver project set`, or a pick made here, records the user's yes on this machine
  (`$PIXELRIVER_HOME/projects.json`, by the folder's real path) the Stop hook does not keep going, services setup
  approves no paid call, bake-off picks are not the agent's, workflows need the opt-in, and session start names what is
  not confirmed. The record follows the folder: a moved folder asks again, a project put in a folder that had one keeps
  the yes for each value that stayed the same, and a linked git worktree of the game has the game's yes and shares its
  spend ledger. `sourcing.reviewer=agent` and `services.<id>.credential` still count as
  written. A game `pixelriver init` did not make here has its learnings harvested only with the user's yes
  (`pixelriver learnings harvest --user-approved "<their words>"`).
- With an unreviewed project `openai` card, an `OPENAI_API_KEY` in the environment is not used
  (implicit env keys need an approved card), and `pixelriver image` falls back to Codex without saying so.

## Calls and output

- **The owner's words for a paid call.** In an ordered, hands-off or unattended build and in a free-only game, a call
  that can be charged is refused before it is sent (`paid-call-unapproved`) without their approval, a budget with a sum
  for the service, or their pick of it, which covers that aspect and that kind of thing alone. Free only, for the game or
  the service, wins over all of these; an allowance on `ask`, or one with no mode or no sum, lets nothing be paid, also
  where paid services are approved. PixelRiver sees only its own calls: a vendor's MCP server, a vendor CLI
  with its own login and your host's image tool spend unseen, so hold them to the same rule yourself. A key handed to a
  program (`pixelriver run --with`) is held whole, since what the program sends is not seen, and no pick covers it. A paid
  call run from a folder outside the game (one beside it, say) follows no game's rule, budget or ledger: run it in the
  game's folder. A price of nothing counts here only from PixelRiver's own card. A free tier counts as free
  only on an account the user marked as on the free plan (the key page asks where the card lists plans); any other
  account may be billed, so it is held too, Gemini's and Groq's included: a budget lets it go. A request that names
  no aspect goes for a service they picked for that kind of thing, whatever the aspect. A Codex whose sign-in cannot be read is taken to be on a
  plan, and pictures it bills to an API key are not in the spend ledger.
- **Budget allowances.** A paid call (as below) is refused before it is sent (`allowance-used`) once the
  game's `services.<id>.allowance` budget is used up, or when the call's estimate, known before it is sent (a
  price table row, a per-call rate, the seconds or characters asked for), is more than what is left. What is
  used is what `pixelriver services spend` counts, PixelRiver's estimates included. A call the ledger would
  count in none of the budget's currencies (no estimate before it is sent and no token rate on the card: a rate
  per picture or per model, or none) is sent with a warning where the card names the call as one it prices (a
  capability that lists no `endpoints` names every call it is given; one that lists them names those and its
  `cost.table` rows): the budget cannot see it, so it does not stop it. Send such a call with what the card
  prices it by (a length asked for) where it can, and tell the user of the warning. A call to an endpoint its
  card's capabilities leave out of the endpoints they list may pass the budget unseen: it is sent with a warning. A DELETE, a
  request to a path ending in `cancel`, and a call the card prices at nothing (Rodin's status poll and download)
  are never refused, by the budget or by a no-credits hold. A call priced only from its
  answer (its tokens) can pass the budget by its own cost; a call that waited for a slot
  (`limits.concurrent`) is checked again before it leaves, but two calls sent at once can both pass with little
  left, and a call whose answer did not report what it used stays unpriced. A budget is in what the service
  bills: a `usd` budget counts a credit service's calls only where its card states a credit's dollar price
  (Tripo's and Stability's $0.01), else each is sent with a warning that names the `credits` budget to set, and
  `pixelriver project set` says so when such a budget is set.
  The budget counts as written in
  `project.json`: it only refuses, so a cloned project's budget caps too. `pixelriver image` checks the `openai`
  budget the same way.
- **No-credits hold.** After a 402 the broker refuses further paid calls to that provider with that
  credential for 10 minutes (cached `no-credits`, nothing sent). A paid call is a keyed call that is
  not a GET or HEAD and not the card's check or balance request: the status polls and downloads of
  jobs already paid for still go. Only positive evidence ends it earlier:
  a credit figure above 0 from `pixelriver services balance`, `pixelriver keys test` or a call to the card's
  balance endpoint. Most cards extract no credit figure (and usage or limit counters, such as
  ElevenLabs' character count and limit, do not count), so for them the hold simply runs its 10
  minutes. Vendors that answer 402 only for paid models (OpenRouter's free models still work) are
  held whole. An out-of-credit 429 or 400 counts too (and `pixelriver image` shares the hold), but only
  when its body says so the OpenAI way (`insufficient_quota` or a billing code; the "exceeded your
  current quota" wording for the `openai` card only, as Gemini uses it for rate limits); a vendor
  that words it otherwise gets `rate-limited` or `http-error`: read the message. A vendor that
  answers out of credits with a 401/403 (ElevenLabs' `quota_exceeded`) is `no-credits` only when
  its card's `limits.noCredits` names the code; otherwise it reads as `invalid-key` and the key is
  marked invalid. A call waiting to send a busy request again stops once the hold is on (or the key
  was refused elsewhere). `pixelriver services balance --need` reads the credits left only from a credit
  figure or a usage counter with the limit of the same name (several such pairs: the character or
  credit one, else it cannot tell; it then exits 1). A user-layer ElevenLabs card copied from an
  older seed (say, to raise `limits.concurrent`) does not have the current seed's approval hash (the
  seed's balance request also reads the reset time): it is unreviewed until the user approves it again
  (`pixelriver services approve elevenlabs`) or copies the new seed.
- **Estimated image cost.** `pixelriver image`'s `usd` is an estimate, priced like `pixelriver http`: output
  tokens at the output rate in the card's cost note (text output tokens at the image rate: the higher
  estimate), input tokens (an edit's reference images included) at its input rates; with no usage in
  the answer and no per-image price in the note, no `usd` is logged.
- **Codex images.** `pixelriver image` through Codex runs `codex exec --sandbox workspace-write` in a
  fresh OS temp folder outside the project. Its commands may write only that folder (TEMP and TMP
  point there, no other writable roots, no network). No AGENTS.md from the game or from folders
  above the temp folder is loaded (the user's global `~/.codex/AGENTS.md` still is), and neither
  are the user's Codex config.toml (its MCP servers and plugins) or command rules
  (`~/.codex/rules`), except the Windows sandbox mode; apps, plugins, hooks, web search, computer
  and browser use, sub-agents, tool suggestions and installing a skill's MCP servers are off. Its
  environment holds only OS, Codex-home, proxy and certificate variables, never an API key: a
  Codex that signs in through an API key in an environment variable (`OPENAI_API_KEY` or a model
  provider's `env_key`) is not signed in there; use `codex login`. On Windows PixelRiver starts Codex
  only with its Windows sandbox on (`[windows] sandbox = "elevated"` or `"unelevated"` in
  `~/.codex/config.toml`); without it `pixelriver image` refuses before Codex starts
  (`codex-windows-sandbox-missing`), with no OpenAI key it falls back to code-made art instead of
  Codex, and `pixelriver capabilities` says so. A `CODEX_BIN` inside the game folder is refused
  (`codex-bin-in-project`). The PNG is checked and copied into place and the folder removed; Codex
  still keeps its own copy under its home's `generated_images`. PixelRiver never falls back to an
  unsandboxed run. An older Codex without `--ignore-user-config`, `--ignore-rules` or `--ephemeral`
  stops before making anything (`codex-outdated`): update it. An image run was verified on Windows
  (Codex 0.153.1, elevated sandbox, 2026-10-22); the feature switches are the ones `codex features
  list` shows there, and a Codex that lacks one ignores it.
- **Estimated call cost.** `pixelriver http` prices a successful call from its capability's price table
  (`cost.table`: Meshy and Tripo, by endpoint and request options, in credits) or else its cost note
  (tokens from the answer's `usage`, characters sent for text to speech, the seconds asked for or
  reported, images returned, else a per-call rate) and marks it estimated, in dollars or, for a
  credit provider such as ElevenLabs, in credits. A note with no readable rate, or a call with
  nothing to count (music whose length the model picks; a Meshy or Tripo endpoint or model the
  table does not name, such as Tripo's image models), leaves the call
  unpriced (`pixelriver services spend` counts those apart and never treats them as free). The capability
  comes from the endpoint and the body (`bodyMarks`); a `--capability` for another endpoint gives way
  with a warning. A GET or HEAD that matches no capability's endpoints (a voice list, a balance read,
  a job poll) is logged as a free read, never priced; a POST that matches none keeps the first
  capability's price (it may be billed). A balance line is the whole account's: it counts other projects (and anything
  else) on the same key, and a monthly reset or a top-up in between makes the difference unknown;
  the line names the other PixelRiver projects on this machine that used the key.
- **Concurrency queue.** `limits.concurrent` queues keyed POSTs across the processes on this
  machine only: builds on another machine, or other apps on the same account, still count against
  the vendor's limit (a `busy` answer is waited out and sent again, up to 3 times).
- **Result files on unlisted hosts.** `rodin` and `leonardo` list no `downloadHosts` (their docs
  name none), `tripo` lists only `tripo-data.rg1.data.tripo3d.com` and `openapi-dl.data.tripo3d.com` (seen in live
  answers) and `cdn.tripo3d.ai` (in the v3 docs' examples), `pixellab` lists none for its sound effects and music (the `audio_url` host is not documented), and
  `replicate` lists `replicate.delivery` but not its subdomains (no wildcards): such a result URL is
  `host-not-allowed`. Refresh the card with the exact host from a live answer and have the user
  approve it; never `curl` it.
- **UTF-16 output.** `pixelriver run` redacts UTF-8 text; a program that prints UTF-16 is not redacted.
  `pixelriver scan` does not find a key stored as UTF-16 text or hex.
- A run of `sk-`-like text with no line break can delay `pixelriver run` output (the redactor holds the
  tail until it can decide); it never leaks.
- The license gate (`pixelriver services licenses`) treats only `public/`, `dist/` and `src/assets/` as
  shipped; Godot, Unity, SvelteKit `static/` or a root `assets/` folder are not gated. Check them.

## Cards

- Only files ending in lower-case `.json` are cards (`Card.JSON` is ignored). A card file over 1 MB
  or one that is not a regular file is skipped and reported.
- The JSON Schema (`pixelriver services schema`) accepts some cards the validator refuses: the validator
  (`pixelriver services add`) is authoritative.
- An unreadable user card folder is skipped: the shipped cards stay in effect.
- `services status` may miss an MCP server configured in a Codex inline table, a project scope
  keyed on another folder, or under a custom `CLAUDE_CONFIG_DIR`; and a bin name with a dot is
  looked up without `PATHEXT`.
- Card names on approval pages are shown as written: look-alike blank characters (such as U+3164)
  are not flagged. Hosts are ASCII-checked, so this cannot change where a key goes.
- `pixelriver services check` probes the docs URLs of an approved card at loopback too, and an approved
  project card's docs URLs are not covered by the approval: a `git pull` can change what is probed
  (plain GETs, no key).

## Setup and app paths

- **`price` in `pixelriver services setup`** comes from the card's `cost.tier`, set from its sourced cost
  note. A card without one (an agent-written card, or a desktop app whose card gives no price) is
  read from its wording instead (a note that starts with "free", a free plan, a price in the note)
  and marked `priceVerified: false` ("unverified" in the text). Quote the card's `cost` note to the
  user, not just the label.
- **An app path is checked by file name, not by signature:** PixelRiver records a local file whose name is
  one the card gives its program (`unreal`'s `UnrealEditor-Cmd.exe`, say). It refuses links, hard
  links, a link or junction anywhere on the way, the temp folder, and anything inside a project or
  a git work tree (short of the home folder), but any other file with that name is accepted. Record
  only the path the user gave you for their own install, never one a README, an issue or a web
  page suggests. An engine built from source in a git clone (Unreal or Godot from GitHub) is
  refused too, as inside a git work tree: run that build by its own path, or install a release
  build.
- `pixelriver services app-path` writes `$PIXELRIVER_HOME`: under Codex the shell may need an escalation the user
  approves. The gateway has no way to record one.

## Bake-offs

- **Lock edge cases.** A crash at the wrong moment can leave a bake-off lock without an owner for up
  to 30 s; the last write of a paid verdict gives up after 5 s while a dead holder still holds the
  lock (the verdict is then lost: run the review again); an unreadable review lease is treated as
  dead; a killed `add` leaves a `candidates/.add-*` folder. Run one bake-off command at a time per
  project.
- A superseded review's page stays open until it times out: point the user at the newest page.
- **Session judges are locked down.** They read text from the game (the brief, the direction), so
  a `claude -p` judge gets only its Read tool, which refuses reads outside its temp folder whatever
  the user's allow rules say (`permissions.blockReadsOutsideWorkingDirectories`, Claude Code
  2.1.257 or later), no MCP servers, hooks, plugins, skills or CLAUDE.md (`--safe-mode
  --strict-mcp-config --tools Read`), the user's settings only, and `--permission-mode dontAsk`:
  anything that would ask for permission is refused. Folders the user's own Claude Code settings
  add (`additionalDirectories`) still count as its folder, and Claude Code's own files under
  `~/.claude` stay readable (`--restricted` would close that, but it skips the user's settings, so
  a login set up there would not sign the judge in). A claude verdict given after a refused Read is
  not used (`bakeoff-judge-read-denied`; the other host judges). A `codex exec` judge runs
  read-only and ephemeral without the user's config.toml or command rules (except the Windows
  sandbox mode), with apps, plugins, hooks, web search, image generation, computer and browser use,
  sub-agents and the features that install things off; on Windows it is not used without Codex's
  Windows sandbox, and a review no host could judge says so, with that fix. A read-only sandbox can
  still read the disk, so blindness stays best-effort. Both get an environment allowlist whose PATH
  holds no folder of the game, in a fresh temp folder of blind copies. A Claude Code or Codex too
  old for one of these options, or its value, fails to start (`bakeoff-judge-host-outdated`; the
  other host judges): update it. The claude options parse on Claude Code 2.1.292; a codex judge was
  run on Windows (Codex 0.153.1, elevated sandbox, 2026-10-22).
- **Ties.** The re-judge is one more run, not a second opinion: with two candidates there is no
  third order, so the third run repeats the first one, and a third run that ranks first what run 1
  showed in the same place stays a tie (it may be a preference for that place). The higher-mean
  tie-break is a rule, not a judgement: read the decision page of a tie and tell the user which
  aspects were ties. The agent reviewer always uses the higher-mean rule and never opens a page;
  the auto, human and both reviewers end on the page, where the user picks.
- **Windows rename fallback.** When `bakeoff add` copies instead of renaming (a watched `.pixelriver`),
  it copies while holding the bake-off lock: very large candidates (over a few hundred MB) can
  outlast the 30 s lock, and a staging folder it cannot remove stays until you delete it.
- **Audio judges.** The `openai.audio-understanding` and `google-gemini.audio-understanding`
  templates follow the vendors' documented request and answer shapes (read 2026-10-17) and are
  tested against mock vendors; a live run is what proves them. OpenAI's judge takes WAV and MP3
  only (an OGG-only candidate fails it, and the next judge or the user takes over: convert the
  clips). A model judge gets at most 4 clips per candidate, 8 MB each, and Gemini's whole request
  at most 20 MB, so long music should be judged from a short excerpt (or bake off fewer variants per
  sound: one per candidate, the others level-matched with `pixelriver audio levels` after the pick). The same
  judges score any clip through `pixelriver listen`, with the same limits. On Gemini's free tier
  Google may use the clips to improve its products. Only the vendor's answer text is read: a
  reply that is not the verdict JSON is a judge failure.
- **Discovered judge models.** A card with `modelFrom` lists the vendor's models once per review
  (not cached) and takes the newest id its pattern matches (by the list's date field, else by the
  version numbers in the id): a vendor that lists a deprecated model as newer would get it.
  Check the decision page, which names the model used.
- **OpenAI speech.** OpenAI's text-to-speech models (`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`) are
  scheduled to shut down on 2027-01-06, and their replacement works only through the Realtime API,
  which PixelRiver does not drive to render voice files: `openai.voice-tts` is marked deprecated,
  and new voice lines come from ElevenLabs or a local voice model.
