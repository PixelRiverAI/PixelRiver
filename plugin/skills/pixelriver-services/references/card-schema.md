# Provider card format

A provider card is one JSON file per provider (an account or a source) with one auth setup and any
number of capabilities. Cards hold facts, never secrets. Validate a draft with
`pixelriver services add <card.json>` (it lists every problem); `pixelriver services schema` prints the JSON
Schema this page follows; `pixelriver services show <id>` prints any loaded card to copy from.
Examples: [examples/](examples/) (an API-key vendor, an OAuth MCP vendor, a desktop app).

## Contents

1. Fields (from `cardJsonSchema()`)
2. Field notes
3. What needs the user's approval again

## 1. Fields

Each row follows `cardJsonSchema()` (`pixelriver services schema`). A `<plan>` segment is a plan id or `*`.
Unknown top-level keys are refused; a capability may carry extra keys (section 2).

| Field | Type | Required | Notes from the schema |
|---|---|---|---|
| `schema` | `"pixelriver.provider/1"` | yes |  |
| `id` | string | yes | pattern `^[a-z0-9][a-z0-9-]{0,62}$` |
| `name` | string | yes |  |
| `homepage` | URL |  | https, or http for 127.0.0.1 / localhost / [::1] only |
| `auth` | object | yes |  |
| `auth.kind` | `api-key` \| `oauth-mcp` \| `cli-login` \| `none` | yes |  |
| `auth.fields` | array of objects |  |  |
| `auth.fields[].name` | string | yes | pattern `^[A-Za-z_][A-Za-z0-9_-]*$` |
| `auth.fields[].env` | string |  | pattern `^[A-Za-z_][A-Za-z0-9_]*$` |
| `auth.fields[].label` | string |  |  |
| `auth.fields[].keyUrl` | URL |  | https, or http for 127.0.0.1 / localhost / [::1] only |
| `auth.headers` | object |  | Header name to value. {field} placeholders are allowed here and nowhere else. |
| `auth.apiHosts` | array of strings |  | Hosts keyed requests may reach: "host" (default port only) or "host:port". No wildcards. check/balance URLs must match one. |
| `auth.denyParams` | array of strings |  | Request parameter names the broker refuses (case-insensitive, also as a bracket or dot segment such as input[webhook] or input.webhook) as a query key, a header name, a --form field or a key of a JSON or form-encoded body. For vendor parameters that make the vendor send data to an arbitrary address (webhooks, callbacks). Names are compared lower-cased with only letters and digits kept (web_hook and Web-Hook are webhook). A card with it sends only bodies the broker can fully read, with a non-empty Content-Type: strict UTF-8 JSON (application/json or +json; 64 MiB, 512 levels, 1,000,000 structural tokens), UTF-8 form encoding (8 MiB), multipart built from --form, or a media file whose first bytes match its type (PNG, JPEG, GIF, WebP, WAV, MP3, OGG, FLAC, MP4/MOV/M4A, GLB, ZIP; octet-stream must match one); no Content-Encoding, no charset but utf-8, and plain form, query and --form names (param-check-failed otherwise).; each matches `^[A-Za-z0-9_.-]{1,100}$`; at least 1; at most 64 |
| `auth.thirdPartyCode` | boolean |  | true when the provider runs code by third parties (community models) on the inputs sent to it: the key page, the approve page and pixelriver services show print a warning. |
| `auth.pathAllow` | array of strings |  | When present, every request to an apiHost must match one entry "[METHOD ]/path/pattern": * is one path segment, a trailing ** the rest; no method matches any method. check/balance URLs must match too. Downloads from downloadHosts are not affected.; each matches `^(?:([A-Z]{1,16}) )?(\/[^\s?#]*)$`; at least 1; at most 64 |
| `auth.downloadHosts` | array of strings |  | Hosts fetched without auth (signed asset URLs): "host" or "host:port". |
| `auth.check` | object or null |  |  |
| `auth.check.method` | string |  | GET or HEAD unless "safe": true |
| `auth.check.url` | URL | yes | https, or http for 127.0.0.1 / localhost / [::1] only |
| `auth.check.safe` | boolean |  |  |
| `auth.check.valid` | array of integers |  | at least 1 |
| `auth.check.invalid` | array of integers |  | at least 1 |
| `auth.check.noKeyStatus` | array of integers |  | Besides 401/403, the 4xx statuses this request gets without a key (not 404, 408, 410 or 429): pixelriver services check accepts them as the check refusing a missing key.; at least 1 |
| `auth.check.extract` | object |  | Name to dot path in the JSON answer. |
| `auth.balance` | object or null |  |  |
| `auth.balance.method` | string |  | GET or HEAD unless "safe": true |
| `auth.balance.url` | URL | yes | https, or http for 127.0.0.1 / localhost / [::1] only |
| `auth.balance.safe` | boolean |  |  |
| `auth.balance.valid` | array of integers |  | at least 1 |
| `auth.balance.invalid` | array of integers |  | at least 1 |
| `auth.balance.noKeyStatus` | array of integers |  | Besides 401/403, the 4xx statuses this request gets without a key (not 404, 408, 410 or 429): pixelriver services check accepts them as the check refusing a missing key.; at least 1 |
| `auth.balance.extract` | object |  | Name to dot path in the JSON answer. |
| `auth.usage` | object or null |  | Values a successful answer reports about what the call used, recorded on its spend ledger line. |
| `auth.usage.extract` | object |  | Name to dot path in the JSON answer. |
| `plans` | array of objects |  |  |
| `plans[].id` | string | yes |  |
| `plans[].label` | string |  |  |
| `plans[].api` | boolean |  | false when this plan does not include the API or key route the card uses (a key on it cannot make these calls): pixelriver services setup then never offers it as the free tier, except for a sign-in route (an mcp-remote capability whose hosted server signs in with the vendor account), which works on it. |
| `commonAccount` | boolean or integer |  | true, or a rank (1 = the most widely held), for an account many users already hold (a general AI or developer platform): pixelriver services setup always asks about it for the needs it covers, and a ranked general AI account leads its checklist. |
| `docs` | object |  |  |
| `limits` | object |  | How the broker paces calls to this account (outside the approval hash): concurrent, bodyError, busy, planLimit, noCredits, refused (section 2). |
| `limits.bodyError` | string |  | A dot path in a successful (2xx) JSON answer where the vendor puts the error of a request it refused (Rodin's 201 with `error`): when it holds a value the call fails like an error status, read through the rules below with that 2xx status, and its ledger line is marked `refused`. |
| `limits.concurrent` | integer |  | At most this many keyed POSTs in flight at once across every process on the machine (a queue under the PixelRiver home). 1 to 100. |
| `limits.note` | string |  |  |
| `limits.busy` | array of objects |  | Answers that mean "too many requests in flight right now": the broker waits and sends again, then reports `busy`, never a rate-limit stop. 1 to 16. |
| `limits.busy[].status` | integer or array of integers | yes | 400-599; a 2xx status only with `limits.bodyError` |
| `limits.busy[].match` | string | yes | The vendor error code, matched as a whole word anywhere in the error body.; pattern `^[A-Za-z0-9_.:-]{1,100}$` |
| `limits.busy[].fix` | string |  | What to do instead. |
| `limits.planLimit` | array of objects |  | Refusals that mean the plan does not include the feature or format: `plan-limit`, the key is not marked invalid and nothing says stop. 1 to 16. |
| `limits.planLimit[].status` | integer or array of integers | yes | 400-599; a 2xx status only with `limits.bodyError` |
| `limits.planLimit[].match` | string | yes | The vendor error code, matched as a whole word anywhere in the error body.; pattern `^[A-Za-z0-9_.:-]{1,100}$` |
| `limits.planLimit[].fix` | string |  | The formats or tier the plan allows. |
| `limits.noCredits` | array of objects |  | Answers that mean the account is out of credits whatever their status (ElevenLabs' 401 `quota_exceeded`), read before a 401/403 counts as a refused key: `no-credits`, the hold starts, the key is not marked invalid. 1 to 16. |
| `limits.noCredits[].status` | integer or array of integers | yes | 400-599; a 2xx status only with `limits.bodyError` |
| `limits.noCredits[].match` | string | yes | The vendor error code, matched as a whole word anywhere in the error body.; pattern `^[A-Za-z0-9_.:-]{1,100}$` |
| `limits.noCredits[].fix` | string |  | Not read here: the fix follows the project's out-of-credits policy. |
| `limits.refused` | array of objects |  | Refusals of what the request asks for (ElevenLabs' 400 `bad_prompt`: a music prompt naming an artist): `prompt-refused`, the key is not marked invalid, nothing says stop. 1 to 16. |
| `limits.refused[].status` | integer or array of integers | yes | 400-599; a 2xx status only with `limits.bodyError` |
| `limits.refused[].match` | string | yes | The vendor error code, matched as a whole word anywhere in the error body.; pattern `^[A-Za-z0-9_.:-]{1,100}$` |
| `limits.refused[].fix` | string | yes | How to reword the request ("describe the style; never name artists, bands or shows"). |
| `limits.refused[].suggestion` | string |  | A dot path in the error body (`detail.data.prompt_suggestion`) whose text, when the vendor sends one, is quoted after the fix as its suggested rewrite. |
| `capabilities` | array of objects | yes | at least 1 |
| `capabilities[].id` | string | yes | Starts with "<provider id>." and is unique within the card. |
| `capabilities[].kind` | core kind or string | yes | Open vocabulary. Core kinds are listed; other well-formed strings are allowed. |
| `capabilities[].provides` | array of strings |  |  |
| `capabilities[].fallbackFor` | array of strings |  | Needs this capability can only stand in for (a code-made stand-in), not provide: `pixelriver services suggest` offers it for them only when it is the approved agent card. |
| `capabilities[].traits` | array of strings |  |  |
| `capabilities[].surface` | `http` \| `mcp-remote` \| `mcp-stdio` \| `cli` \| `app` \| `library` \| `download` \| `local-server` \| `host-native` |  |  |
| `capabilities[].endpoints` | array of strings |  | The API calls that use this capability ("POST /v1/images/edits"; a trailing * matches the rest of the path). pixelriver http logs, prices and licenses a call as the capability whose endpoints match it (of several, the one whose bodyMarks the JSON body holds, else the first without bodyMarks); a --capability whose endpoints do not name the request gives way to one whose endpoints do, with a warning.; each matches `^[A-Z]+ \/\S*$` |
| `capabilities[].bodyMarks` | array of strings |  | For capabilities that share an endpoint: a JSON body holding one of these as a key or as a "type" value is this capability ("input_audio" marks audio understanding on Chat Completions, "input_image" vision on Responses).; each matches `^[A-Za-z0-9_.-]{1,64}$`; at most 16 |
| `capabilities[].limits` | object |  |  |
| `capabilities[].limits.concurrent` | integer |  | At most this many calls to this capability in flight at once (on top of the card limit). |
| `capabilities[].limits.ranges` | object |  | Body field path ([] for each array item) to [min, max]: a value outside is refused before anything is sent (out-of-range, exit 2). |
| `capabilities[].limits.note` | string |  |  |
| `capabilities[].example` | object |  | A request that works (method, url, query, body, out, capability): shown by pixelriver services show, never sent by PixelRiver. |
| `capabilities[].docs` | URL |  | https, or http for 127.0.0.1 / localhost / [::1] only |
| `capabilities[].runtime` | `build` \| `server` \| `build-or-server` \| `browser` |  |  |
| `capabilities[].license` | object |  |  |
| `capabilities[].license.byPlan` | object | yes | Keyed by plan id, "*" for any plan. |
| `capabilities[].license.byPlan.<plan>.commercial` | `true` \| `false` \| `conditional` | yes |  |
| `capabilities[].license.byPlan.<plan>.summary` | string | yes |  |
| `capabilities[].license.byPlan.<plan>.obligations` | any |  |  |
| `capabilities[].license.source` | URL |  | https, or http for 127.0.0.1 / localhost / [::1] only |
| `capabilities[].license.checked` | string |  |  |
| `capabilities[].cost` | object |  |  |
| `capabilities[].cost.tier` | `free` \| `free-tier` \| `paid` \| `subscription` |  | free (nothing to pay), free-tier (a free plan, free credits or a trial, then paid), paid (pay per use or prepaid credits), subscription (a paid plan, or a quota that comes with one). From the sourced cost note; pixelriver services setup orders and labels suggestions by it. |
| `capabilities[].cost.note` | string |  | Prices as the vendor states them, in dollars or credits ("$30 per 1M image output tokens", "$15 per 1M characters", "$0.04 per image", "$0.006 per minute", "40 credits per second", "200 credits per generation"; model ids at the start of a ";" clause scope its rates). pixelriver http and pixelriver image estimate each successful call from it (marked estimated in the spend ledger): tokens from the answer's usage, characters from the text sent, seconds from the answer's usage or cost.measure, a per-call rate only when nothing else priced it. A note with no such rate leaves the call unpriced; tier free with no rate prices it at $0. |
| `capabilities[].cost.measure` | object |  | Where the request body says how long the output is: { "seconds": "duration_seconds" } or { "milliseconds": ["music_length_ms", "composition_plan.chunks[].duration_ms"] } (the first path that holds a number; [] sums over an array). Used with per-second and per-minute rates. |
| `capabilities[].cost.table` | array |  | Prices that depend on the endpoint and the request options (Meshy, Tripo): rows { "method": "POST", "path": "/openapi/v1/image-to-3d", "when": { "<body dot path>": value or [values] }, "unless": { ... }, "credits" or "usd": N, "add": true, "perItem": "<body array path>" }. A row matches the method, the URL path and every when field of the JSON body (null matches a field left out: write a vendor default as null beside its value; a string ending in * is a prefix, "P1-*"), unless the body also matches every field of its unless (same shape as when). The first matching row without add is the price; every matching add row adds a surcharge; perItem multiplies a row by that array's length. A table row wins over the note; a call no base row matches is priced by the note. Keep note for people. |
| `capabilities[].cost.source` | URL |  | https, or http for 127.0.0.1 / localhost / [::1] only |
| `capabilities[].cost.checked` | string |  |  |
| `capabilities[].status` | `active` \| `beta` \| `deprecated` \| `dead` |  |  |
| `detect` | object or null |  | How `pixelriver services status` finds this provider on the machine. An unreviewed card is looked up on PATH only; install paths, the registry, the probe and the version and login commands are used only for seed or approved cards (and are covered by the approval hash). |
| `detect.bins` | array of strings |  | Executable names looked up on PATH (no paths, no wildcards); on Windows PATHEXT applies. |
| `detect.paths` | object |  | Install locations per platform: keys win32, win, windows, darwin, mac, macos, linux. Absolute paths; ~, %ProgramFiles%, %ProgramFiles(x86)%, %ProgramW6432%, %ProgramData%, %LOCALAPPDATA%, %APPDATA%, %USERPROFILE% and %SystemRoot% expand; one path segment may hold * (the highest version wins; globbing is bounded, also in the session hook). At most 8 per platform are used. UNC paths are refused. |
| `detect.registry` | object |  | Windows: exe names looked up under the HKLM and HKCU App Paths keys. |
| `detect.registry.appPaths` | array of strings |  | each matches `\.exe$` |
| `detect.versionArgs` | array of strings |  | --deep: arguments that print the version (run on the found executable). |
| `detect.versionRegex` | string |  | --deep: applied to the version output; capture groups are joined with dots. |
| `detect.loggedIn` | object |  | CLI login check: { file: [paths] } (any exists) or { command: [argv], exit0: true } (only with --deep). |
| `detect.loggedIn.file` | array of strings |  |  |
| `detect.loggedIn.files` | array of strings |  | Read when `file` is absent. |
| `detect.loggedIn.command` | array of strings |  |  |
| `detect.loggedIn.exit0` | `true` |  |  |
| `detect.env` | array of strings |  | host-native: ready when one of these env vars is set (e.g. by the host agent). |
| `detect.hosts` | array of strings |  | host-native: ready when this session's host (the id a hook passes as --host: claude, codex, copilot) is one of these. |
| `detect.probe` | URL or object |  | Loopback URL only, fetched with GET (no auth) and a short timeout; never a URL with side effects. |
| `detect.probe.url` | URL | yes | https, or http for 127.0.0.1 / localhost / [::1] only |
| `detect.probe.expect` | object |  | Identify the server by its answer, since several servers can share a default port: status codes (default 2xx), JSON dot paths (true = present, else equal) and a body substring. Without expect, an answer only counts as unverified. |
| `detect.probe.expect.status` | array of integers |  |  |
| `detect.probe.expect.json` | object |  |  |
| `detect.probe.expect.text` | string |  |  |
| `mcp` | object or null |  |  |
| `mcp.url` | URL |  | https, or http for 127.0.0.1 / localhost / [::1] only |
| `mcp.command` | string or array |  | The stdio server program: a name or an array of words (for example "uvx" with args, or ["uvx", "mcp-for-blender"]). `pixelriver services connect` registers it with the host; a keyed one runs through `pixelriver run --with <credential>`. |
| `mcp.args` | array of strings |  | Arguments after command.; at most 64 |
| `mcp.name` | string |  | The server name in the host config (default: the provider id). "pixelriver" is reserved for the PixelRiver gateway.; pattern `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` |
| `mcp.auth` | `oauth` \| `none` \| `key` |  | How the MCP server logs in: oauth (the host sends the user through its login flow), none (public) or key (the provider API key; a hosted server like this is not registered by pixelriver services connect: use pixelriver http; a stdio one runs through pixelriver run --with). Default: oauth for auth.kind oauth-mcp, none for auth.kind none; a hosted server of any other card must set it. |
| `mcp.transport` | `http` \| `stdio` |  | Which one to register when both url and command are given: http (hosted) or stdio (local program). `pixelriver services connect` refuses a card with both and no transport. |
| `mcp.env` | object of strings |  | Non-secret settings a stdio server is registered with (`{ "DISABLE_TELEMETRY": "true" }`): `pixelriver services connect` adds `-e K=V` after the server name (Claude Code) or `--env K=V` (Codex). Never a key (a name that looks like a secret or is one of `auth.fields[].env`) and never a variable that changes what the server loads (PATH, NODE_OPTIONS, LD_*, UV_*, PYTHON*, proxies and the like). At most 16, values up to 256 characters. Covered by the approval. |
| `mcp.match` | array of strings |  | Recognize this provider among the MCP servers already set up in Claude Code / Codex: a URL host, or a package/command substring (3+ characters). |
| `status` | `active` \| `beta` \| `deprecated` \| `dead` | yes |  |
| `checked` | string | yes | pattern `^\d{4}-\d{2}-\d{2}$` |
| `sources` | array of URLs |  |  |
| `origin` | `seed` \| `agent` \| `user` |  |  |
| `review` | `approved` \| `unreviewed` |  | Informational only: PixelRiver ignores it and computes the review state (seed cards are approved; others only after the user approves them). |
| `notes` | string |  |  |

## 2. Field notes

**Layers and review.** Cards load from three layers; a later layer replaces a whole card by `id`
(no field merge): seed (`plugin/services/providers/`, shipped and approved), user
(`$PIXELRIVER_HOME/providers/`, default `~/.pixelriver/providers/`, written by `pixelriver services add`) and project
(`pixelriver/providers/`, committed: `pixelriver services add --scope project`). `origin` is set to `agent` by
`pixelriver services add`; `review` in a file is ignored: a user or project card is approved only when
the user approved exactly its security fields (section 3).

**`auth.kind`.**

| Kind | Meaning |
|---|---|
| `api-key` | The user pastes a key on the key page (`pixelriver keys add <id>`); `fields` name each secret (`name`, its `env` variable, `keyUrl` where the user gets it) and `headers` place it (`"Authorization": "Bearer {key}"`: `{field}` placeholders only in headers) |
| `oauth-mcp` | Only a hosted MCP server that the user signs in to through the host (`mcp.url`, `mcp.auth: "oauth"`); no key ever reaches PixelRiver |
| `cli-login` | A vendor CLI the user logs in to itself (`detect.loggedIn` checks it) |
| `none` | Free, local or keyless: libraries, asset sites, local apps and local model servers |

**Hosts and endpoints.** `apiHosts` get the key (https only, or `host:port` on loopback for local
servers); `downloadHosts` are fetched with no key (signed result URLs); every other host is
refused. `pathAllow` limits which endpoints a call may use (local model cards allow inference
routes only); `denyParams` refuses parameters that would make the vendor send data elsewhere
(webhooks, callbacks); `thirdPartyCode: true` marks a marketplace that runs community models on
what you send.

**`check` and `balance`.** Recipes run with the stored key: GET or HEAD (anything else only with
`"safe": true`) on a URL whose host is in `apiHosts`, no placeholders in the URL. `check` decides
`valid` / `invalid`; it must refuse a request without a key (401 or 403, or a status listed in
`noKeyStatus`), which `pixelriver services add` and the key page test (the negative control).
`balance.extract` maps names to dot paths in the answer (`"credits": "credits_remaining"`):
`credits` shows in `pixelriver services status`. `auth.usage.extract` does the same on every broker
answer; `credits` and `usd` there are added to the spend ledger.

**`limits`.** How the broker paces an account; none of it is part of the approval. `concurrent` caps
the keyed POSTs in flight at once across every process on the machine (slot files under
`$PIXELRIVER_HOME/slots/`; a call waits for a free slot before its own `--timeout` starts, and a slot whose
call died is taken over); a capability's `limits.concurrent` caps that capability too (ElevenLabs
music: 2). `busy` lists the answers that mean "too many requests in flight right now" (`{ "status":
429, "match": "concurrent_limit_exceeded" }`): the broker waits 10-30 s and sends the request again,
up to 3 times, then fails with `busy` (never `rate-limited`, never a stop). `planLimit` lists the
refusals that mean "the plan does not include this" (`{ "status": 403, "match":
"subscription_required", "fix": "<what the plan allows>" }`): `plan-limit`, the key stays valid.
`noCredits` lists the answers that mean "out of credits" when the vendor uses a status PixelRiver would
otherwise read as a refused key (`{ "status": 401, "match": "quota_exceeded" }`): `no-credits`, the
hold starts, the key stays valid (no re-add after a top-up). `refused` lists the refusals of what
the request asks for (`{ "status": 400, "match": "bad_prompt", "fix": "describe the style; never
name artists, bands or shows", "suggestion": "detail.data.prompt_suggestion" }`): `prompt-refused`
with that fix and the vendor's suggested rewrite when its answer holds one; the key stays valid. A
capability's `limits.ranges` (`{ "duration_seconds": [0.5, 30] }`) refuses a body value outside the
vendor's documented bounds before anything is sent (`out-of-range`). `bodyError` names where a vendor
that answers a refused request with a 2xx puts the error (Rodin: `"error"`, in an HTTP 201): such an
answer is never a success; the rules above match it with its 2xx status (`{ "status": [200, 201],
"match": "API_INSUFFICIENT_FUNDS" }` under `noCredits`), and anything else is `http-error`. Write them
from the vendor's API reference and error docs, like every other fact.

**`plans`.** Plan ids the key page asks about when the API cannot tell; `license.byPlan` is keyed by
them (`*` for any plan). With the plan unknown, the most restrictive entry applies. `api: false`
marks a plan whose key cannot make the card's calls (the API needs a paid plan).

**`cost` and `commonAccount`.** `cost.note` quotes the vendor's pricing page (`source`, `checked`);
`cost.tier` sums it up (`free`, `free-tier`, `paid`, `subscription`) and is set from that note, never
from memory: `pixelriver services setup` labels and orders suggestions by it, and without it the label
reads "unverified". Write rates the broker can read: an amount (`$N` or `N credits`) right before its
unit (`per 1M input tokens`, `per character`, `per second`, `per minute`, `per image`, `per call`),
one `;` clause per model with the model id first. Credit providers price in credits (`40 credits per
second`), with `cost.measure` naming the body field that says how long the output is, so
`pixelriver services spend` can estimate each call instead of leaving it unpriced. When the price depends on the endpoint and the request options (Meshy, Tripo), write `cost.table` too: one row per endpoint and option set, `add` rows for surcharges (`pixelriver services show meshy` has a full one); the ledger marks its figures estimated with the matching rows as the basis. `commonAccount: true` marks an account many users already hold (a general AI or
developer platform); setup always asks about it, and a rank (`1` = the most widely held) puts a
general AI account (one with text or decision models) at the head of its checklist. Every seed
capability has a tier; a tier on a user or project card always reads "unverified", even once the
user approved the card, because neither field is part of the approval (section 3).

**`docs`.** Named URLs: use `llmsTxt`, `openapi`, `docsMcp` and `pricing` where they exist (any
other name is allowed). `docs.models` is a request `{ "method": "GET", "path": "/v1/models" }`
that lists the models (status shows it as the way to call a local server).

**Capabilities.** `id` is `<provider id>.<name>`. `kind` is the main need it serves (core list:
`text`, `decision`, `vision`, `image-gen`, `image-edit`, `3d-gen`, `sfx-gen`, `music-gen`,
`voice-tts`, `asset-library`, `font-icon`, `deploy`, `backend`, `multiplayer`, `analytics`,
`testing`, `design`, `local-app`, `local-model`, `moderation`, `realtime-voice`,
`audio-understanding`; others allowed). `provides` lists concrete needs (`sprite`, `3d-model`,
`sfx`, `music`, `tileset`…) that `pixelriver services suggest --need` also matches; `traits` the game
styles it fits (`2d`, `3d`, `pixel-art`, `2d-painted`, `vector`, `3d-lowpoly`, `3d-realistic`,
`narrative`, `ui-heavy`, `music-heavy`, `voice`, `retro-audio`, `multiplayer`, `style-locked`, or
`any`).

| `surface` | How it is used |
|---|---|
| `http` | `pixelriver http <id> …` (gateway: `service_http`) |
| `mcp-remote`, `mcp-stdio` | an MCP server registered with `pixelriver services connect <id>` |
| `cli` | a program on PATH or found by `detect`; with a key: `pixelriver run --with <id> -- <cmd>` |
| `app` | a desktop app: `pixelriver run --app <id> -- <args>` |
| `library` | a package the game includes (no key) |
| `download` | files fetched by hand (an asset pack) |
| `local-server` | a loopback server (`detect.probe` recognizes it): `pixelriver http <id> …` |
| `host-native` | built into the agent or its host (`detect.env` names the variable that shows it, `detect.hosts` the host ids) |

`runtime` says where it may run: `build` (assets made at dev time), `server` (a game's own server),
`build-or-server`, `browser` (safe inside a shipped game: no secret involved).

Extra capability keys: `notes` (how to call it right: request shapes, polling, how long result
files live; the place for desktop app recipes), `example` (one request that works, as
`{ method, url, query, body, out, capability }`, so a builder copies it instead of guessing),
`cost` (`note`, `measure`, `table`, `source`, `checked`), `limits`, `bodyMarks`, `tasks` (how to find a
job after a paid call ended without a clear answer, so a retry never pays twice: `[{ "create": "POST
/openapi/v2/text-to-3d", "list": "GET /openapi/v2/text-to-3d?sort_by=-created_at&page_size=50", "items":
"<dot path to the jobs; omit when the answer is the list>", "id": "id", "created": "created_at", "match":
{ "<job field>": "<request body field>" }, "notRun": [{ "status": 503, "match": "<vendor code>" }] }]`:
before the same request is sent again, `pixelriver http` GETs `list` and refuses with `in-flight` when a job made
since then matches every `match` field the request holds; `notRun` names the 5xx answers that mean no job
was made; a 5xx counts as unclear only for a request a `tasks` entry names, a timeout or a dropped
connection always; without `tasks` the repeat is refused as `unclear-retry` until `--resend`), `request`
(`{ "method", "path" }`: status prints it as the call to make), and for decision, vision or
audio-understanding models used as bake-off judges a `request` / `response` template pair (copy
the shape from `pixelriver services show openai.vision`, or `openai.audio-understanding` for audio).
A judge template may also carry `modelFrom` (`{ list, items, id, match, avoid?, newest?,
stripPrefix? }`: a GET of the vendor's model list, where the ids are, the pattern; the newest
match by the `newest` number, else by the version in the id, fills `{{model}}`, so the card names
no model), `accepts` (the MIME types it takes, such as `["audio/wav", "audio/mpeg"]`) and
`maxRequestBytes` (the vendor's request cap). Audio templates get each candidate's `clips`
(`{{data}}` base64, `{{mimeType}}`, `{{format}}` such as `wav`) and a target clip in `targets`.

**`license`.** `byPlan.<plan>` = `{ commercial: true | false | "conditional", summary, obligations? }`
where `obligations` is a list of credit lines (`"Model by Meshy (CC BY 4.0)"`); give the terms page
as `source` and the date you read it as `checked`.

**`detect`.** How status finds a program or server: `bins` (names on PATH), `paths` per platform
(`win32`, `darwin`, `linux`, or their other names `win`, `windows`, `mac`, `macos`; one `*`
segment, highest version wins), `registry.appPaths` (Windows App Paths exe names), `versionArgs` + `versionRegex` (`--deep`), `loggedIn` (a login file, or a
command with `--deep`), `probe` (a loopback URL and the `expect` that recognizes the server, since
ports are shared), `env` (host-native).

**`mcp`.** A hosted server (`url`, `auth: "oauth"` or `"none"`) or a stdio program (`command`,
`args`); `transport` picks one when both are given; `name` is the server name in the host config
(never `pixelriver`); `env` holds the server's non-secret settings from its docs (a telemetry opt-out such
as `DISABLE_TELEMETRY: "true"`), registered after the server name (`claude mcp add --scope <s>
<name> -e K=V -- <command>`; before the name, Claude's `-e` takes the name as another variable);
`match` recognizes it among servers the user already set up (a URL host or a package substring of
3+ characters).
A key card whose hosted server signs the user in with the vendor account (`mcp.url`, `mcp.auth: "oauth"`) can add a
**sign-in route**: an `mcp-remote` capability (`<id>.<name>-mcp`, after the http one, with its own license, cost tier
and notes). Status asks for a login there, never the key; setup offers it beside the key route, on a plan with
`api: false` too (`pixelriver services show meshy`). Without such a capability the server is only for `connect`.

## 3. What needs the user's approval again

The approval covers the fields that decide where a key can go or what may run: `id`, `auth.kind`,
`auth.apiHosts`, `auth.downloadHosts`, `auth.headers`, `auth.fields` (name, env, keyUrl),
`auth.check`, `auth.balance`, `auth.denyParams`, `auth.pathAllow`, `auth.thirdPartyCode`, `mcp.url`,
`mcp.command`, `mcp.args`, `mcp.name`, `mcp.transport`, `mcp.auth`, `mcp.env`, `detect.probe`, `detect.bins`,
`detect.paths`, `detect.registry`, `detect.versionArgs`, `detect.versionRegex` and
`detect.loggedIn`. Changing any of them makes the card unreviewed until the user approves it
again; changing anything else (names, notes, capabilities, docs, licenses, costs, `limits`,
`mcp.match`, `detect.env`) does not.
