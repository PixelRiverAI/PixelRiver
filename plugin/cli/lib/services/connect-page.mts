// Connect: the one page where the owner pastes a key, approves a service, or both, and the closing screens shown
// after it. All are self-contained documents with no script and no image: every card string is escaped and shown so
// that it cannot be visually spoofed, and a page never holds a key value. `renderConnectPage` draws every variant;
// `renderKeyPage` and `renderApprovePage` (the two page kinds) call it. The page server (./pages.mts) re-exports the
// renderers; the page kinds that serve them are in ../commands/keys.mts and ./extend.mts.
//
// Interpolation rule (structural): every `${…}` in this file's HTML is one of
//   text(v)          element content: escaped, invisible characters shown (visibleHtml);
//   textNoMarkup(v)  content that cannot hold markup (<title>, <option>): escaped, invisible characters as \u{…};
//   attr(v)          a quoted attribute value (href, value, name, for): escaped only, so it round-trips;
// or HTML this file built from those. There is no other escaping alias: a new site has to pick one.
import { isRecord } from '../guards.mts';
import { iconSvg } from '../ui-kit.mts';
import type { LoadedCard } from './cards.mts';
import { THIRD_PARTY_CODE_WARNING, isLoopbackUrl, runsThirdPartyCode, securityHash } from './cards.mts';
import { readCredentials } from './credentials.mts';
import { testKeystoreFile } from './keystore.mts';
import { CLOSING_NEXT, closesAtText, escapeHtml, htmlPage, visibleHtml, visibleText } from './page-html.mts';


/** A quoted attribute value. Never for text a user reads: use `text`. */
const attr = escapeHtml;
/** Element content (the default for anything rendered as text). */
const text = visibleHtml;
/** Content of an element that cannot hold markup (`<title>`, `<option>`). */
const textNoMarkup = (value: unknown) => escapeHtml(visibleText(value));

/**
 * The rules every Connect document shares, forms and closing screens alike. Machine words follow one rule on every
 * page: a host is in a box (`.host`); one value, inside a sentence or alone in its cell or line, is plain code with no
 * chip around it, so it lines up with the words beside it and a full stop sits against it; several values together are
 * chips, and in a table cell or in the fold under the table each chip is a line of its own, so a method stays with its
 * path. And `.same`, a muted line that opens to show the detail behind it.
 */
const SHARED_CSS = `.lead code,.key-note code,.footnote code,.closing-lead code,.table td>code:only-of-type{padding:0;background:none}
.table td>code:not(:only-of-type),.same dd>code:not(:only-of-type){display:block;width:fit-content;max-width:100%;margin:2px 0;padding:1px 5px;background:var(--surface-2)}
.same{margin:var(--sp-2) 0}
.same>summary{display:flex;gap:var(--sp-2);color:var(--muted);cursor:pointer;list-style:none}
.same>summary:hover{color:var(--text)}
.same>summary::-webkit-details-marker{display:none}
.same>summary::before{content:"▸";color:var(--muted)}
.same[open]>summary::before{content:"▾"}
.same>.kv,.same>p{margin:var(--sp-2) 0 0 var(--sp-4)}
@media (max-width:560px){.same>.kv,.same>p{margin-left:0}}`;

/**
 * The form's own rules beside the kit's and the shared ones: the destination row at the head of the key card; the rows
 * of the "What you are approving" card, one gap above the disclosures that follow it; a list behind a small button
 * (`.fold`); a disclosure drawn as a card of the stack it belongs to, with the terms link under its table; the command
 * of a danger notice as a block, and a single setting under it as plain code; a send button that is an outline, not
 * filled, while a required tick box is unticked; a button that may wrap; a long card string that wraps inside the
 * column; and the license table, whose commercial-use pill stays on one line while every other cell wraps (the
 * capability column keeps a share of the width, so a usual id fits on one line), with the plan label of its stacked
 * form (that cell carries no attribute).
 */
const CONNECT_CSS = `${SHARED_CSS}
.dest{align-items:center;gap:6px var(--sp-2);font-size:var(--fs-read)}
.dest svg.ic{align-self:center;color:var(--link)}
.dest strong{font-weight:600}
.scope{margin-bottom:var(--sp-3)}
.scope>p{margin:0;padding:var(--sp-3) 0;border-top:1px solid var(--line-soft)}
.scope>p:first-child{padding-top:0;border-top:0}
.scope>p:last-child{padding-bottom:0}
.scope>ul{margin:0 0 var(--sp-3)}
.scope>ul:last-child{margin-bottom:0}
.scope strong{font-weight:600}
.scope>p>code,.scope li>code:only-of-type{padding:0;background:none}
.fold{display:inline-block;max-width:100%;vertical-align:middle;margin-left:var(--sp-1)}
.fold[open]{display:block;margin:var(--sp-1) 0 0}
.fold>summary{display:inline-flex;align-items:center;gap:6px;min-height:24px;padding:0 var(--sp-2);border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--text);font-size:var(--fs-ui);font-weight:600;cursor:pointer;list-style:none}
.fold>summary:hover{border-color:var(--line-field);background:var(--surface-3)}
.fold>summary::-webkit-details-marker{display:none}
.fold>summary::before{content:"▸";color:var(--muted)}
.fold[open]>summary::before{content:"▾"}
.fold>ul{margin:var(--sp-2) 0 0}
.more{margin:var(--sp-3) 0;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.more>summary{padding:var(--sp-3) var(--sp-4);border-radius:var(--r-lg)}
.more>summary:hover{background:var(--hover)}
.more>.card{margin:0;padding:var(--sp-4);border:0;border-top:1px solid var(--line-soft);border-radius:0;background:none}
.table .sub{font-size:var(--fs-ui)}
.lic-src{margin:var(--sp-3) 0 0;padding-top:var(--sp-3);border-top:1px solid var(--line-soft);color:var(--muted);font-size:var(--fs-ui)}
@media (min-width:561px){.lic th:first-child{width:28%}
.lic td:first-child{overflow-wrap:break-word}
.lic td:nth-child(3){white-space:nowrap}}
.notice>strong+br+code{display:block;margin:var(--sp-2) 0 var(--sp-1);padding:var(--sp-2) var(--sp-3);border:1px solid var(--n-line,var(--line));border-radius:var(--r-sm);background:var(--surface-1);color:var(--text);font-size:var(--fs-ui);line-height:1.5}
.notice>strong+br+code+br{display:none}
.notice>code:nth-of-type(2):last-of-type{padding:0;background:none}
.card form>.notice{margin-top:0}
.key-note{margin:calc(-1 * var(--sp-1)) 0 var(--sp-4);color:var(--muted);font-size:var(--fs-ui)}
input[type="hidden"]+.check{margin-top:0}
form:has(.check input:required:not(:checked)) .btn-submit{background:var(--surface-2);border-color:var(--accent-line);color:var(--accent-text);box-shadow:none;transform:none}
.doc h1,.lead,.field label,.field-hint,.footnote,.key-note,.actions-note,.check{overflow-wrap:anywhere}
.actions .btn{max-width:100%;padding-top:var(--sp-2);padding-bottom:var(--sp-2);line-height:1.25;white-space:normal;overflow-wrap:anywhere;text-align:center}
@media (pointer:coarse){.fold>summary{min-height:var(--h-md)}}
@media (max-width:560px){.lic td:nth-child(2){padding-left:128px;min-height:1.45em}
.lic td:nth-child(2)::before{content:"Plan";position:absolute;left:0;top:6px;width:124px;white-space:nowrap;color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}}`;

/**
 * The closing screens' own rules beside the shared ones: a long name, id or command from a card wraps inside the
 * column, the license rows sit on the page ground like the list above them, and the line under the commands says
 * where to run them.
 */
const CLOSING_CSS = `${SHARED_CSS}
.closing{overflow-wrap:anywhere}
.closing .table{margin:var(--sp-3) 0}
.closing textarea{width:100%;resize:vertical;padding:var(--sp-3);font:inherit;font-family:monospace;background:var(--surface-2);color:var(--text);border:1px solid var(--line-field);border-radius:var(--r-md);user-select:all}
.closing-hint{margin:var(--sp-3) 0 0;color:var(--muted);font-size:var(--fs-ui)}`;

/**
 * The file of the test key store this process uses (PIXELRIVER_TEST=1 with PIXELRIVER_TEST_KEYSTORE), or null in a
 * normal run: keys saved through a page then go to that plain file, not to the system key store.
 */
function activeTestStore(env: Record<string, string | undefined> = process.env): string | null {
  try {
    return testKeystoreFile(env);
  } catch {
    return null;
  }
}

/** A URL we may link to: https, or http on a loopback host; never one with credentials. */
function safeUrl(value: unknown) {
  if (typeof value !== 'string') return null;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:' || (u.protocol === 'http:' && isLoopbackUrl(u.href))) return u;
  return null;
}

/** Does `value` parse as a URL with a user name or password in it? */
function hasCredentials(value: unknown) {
  try {
    const u = new URL(String(value));
    return Boolean(u.username || u.password);
  } catch {
    return false;
  }
}

/**
 * A link that opens in a new tab with no referrer, followed by its host in plain sight (after `joiner`), so a link
 * text can never hide where it goes. An unsafe URL is shown as text only.
 */
function linkWithHost(url: unknown, label: unknown, joiner = ' ', accessible = '') {
  const u = safeUrl(url);
  if (!u) return `${text(label)} <span class="muted">(link not shown: ${hasCredentials(url) ? 'it holds a user name or password' : 'not https'})</span>`;
  return `<a href="${attr(u.href)}" target="_blank" rel="noopener noreferrer"${accessible ? ` aria-label="${textNoMarkup(accessible)}"` : ''}>${text(label)}</a>${joiner}<span class="host">${text(u.host)}</span>`;
}

const displayName = (provider: LoadedCard) => (typeof provider?.name === 'string' && provider.name.trim() ? provider.name : String(provider?.id ?? 'provider'));
/**
 * A card's display name with its provider id, "PixelForge (pixelforge)": the name is cosmetic and outside the approval
 * hash, so the title of a Connect page always shows the id it really is for.
 */
export const namedWithId = (provider: LoadedCard) => {
  const name = displayName(provider);
  const id = String(provider?.id ?? '');
  return id && name !== id ? `${name} (${id})` : name;
};

function planLabel(provider: LoadedCard, planId: unknown) {
  if (planId === '*') return 'any plan';
  const plan = (Array.isArray(provider?.plans) ? provider.plans : []).find((p) => isRecord(p) && p.id === planId);
  return plan && typeof plan.label === 'string' && plan.label ? plan.label : String(planId);
}

const COMMERCIAL: Record<string, string> = { true: 'yes', false: 'no', conditional: 'conditional' };

/** The sentence a Connect page says about its own time limit, or '' without one. */
function closesAtSentence(expiresAt: string | null | undefined, what: string) {
  const at = closesAtText(expiresAt);
  return at ? ` It stays open until ${at}; to ${what} after that, get a new page the way you got this one.` : '';
}

type LicenseRow = { capability: string; plan: string; commercial: string; summary: string; source: string | null; checked: string | null };

/**
 * License rows for a card: one per capability and plan entry. With `plan`, only that plan's entry (or the
 * `*` entry) of each capability.
 */
export function licenseRows(provider: LoadedCard, plan: string | null = null): LicenseRow[] {
  const rows: LicenseRow[] = [];
  for (const cap of Array.isArray(provider?.capabilities) ? provider.capabilities : []) {
    const lic = isRecord(cap) && isRecord(cap.license) && isRecord(cap.license.byPlan) ? cap.license : null;
    if (!lic) continue;
    let entries = Object.entries(lic.byPlan);
    if (plan) {
      const own = entries.find(([id]) => id === plan) ?? entries.find(([id]) => id === '*');
      entries = own ? [own] : [];
    }
    for (const [id, entry] of entries) {
      if (!isRecord(entry)) continue;
      rows.push({
        capability: String(cap.id ?? cap.kind ?? ''),
        plan: id,
        commercial: COMMERCIAL[String(entry.commercial)] ?? 'unknown',
        summary: typeof entry.summary === 'string' ? entry.summary : '',
        source: typeof lic.source === 'string' ? lic.source : null,
        checked: typeof lic.checked === 'string' ? lic.checked : null,
      });
    }
  }
  return rows;
}

/** Whether a plan may be used commercially, as a status pill that carries its word. */
const COMMERCIAL_PILL: Record<string, string> = { yes: '<span class="pill k-acc">Yes</span>', no: '<span class="pill k-rej">No</span>', conditional: '<span class="pill k-warn">Conditional</span>', unknown: '<span class="pill">Unknown</span>' };
/** The same word on a screen that may show no green (a key that was not checked): "Yes" is a neutral pill there. */
const commercialPill = (commercial: string, green: boolean) => (commercial === 'yes' && !green ? '<span class="pill">Yes</span>' : COMMERCIAL_PILL[commercial]);

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * "License by plan": a disclosure (no script) holding one row per capability and plan. It is open when a listed plan
 * is not cleared for commercial use. A card without license terms gets one sentence instead.
 */
function licenseSection(provider: LoadedCard) {
  const rows = licenseRows(provider);
  if (rows.length === 0) return '<p class="muted">This service lists no license terms. Check its terms before you ship anything made with it.</p>';
  const metaOf = (r: LicenseRow) => `${r.source ? linkWithHost(r.source, 'Terms', ' at ') : ''}${r.checked ? `${r.source ? ' ' : ''}<span class="keep">${r.source ? '· ' : ''}checked ${text(r.checked)}</span>` : ''}`;
  // rows that all name the same terms page and date say neither: the page is linked once under the table, and the
  // date is in the summary line
  const shared = rows.length > 1 && rows.every((r) => r.source === rows[0].source && r.checked === rows[0].checked);
  const terms = shared && rows[0].source ? linkWithHost(rows[0].source, 'Terms', ' at ') : '';
  const body = rows
    .map((r) => {
      const meta = shared ? '' : metaOf(r);
      return `<tr><td><code>${text(r.capability)}</code></td><td>${r.plan === '*' ? 'Any plan' : text(planLabel(provider, r.plan))}</td><td data-label="Commercial use">${COMMERCIAL_PILL[r.commercial]}</td><td data-label="Terms">${text(r.summary)}${meta ? `<span class="sub">${meta}</span>` : ''}</td></tr>`;
    })
    .join('');
  const checked = rows.map((r) => r.checked).filter(Boolean).sort()[0];
  const tally = `${count(new Set(rows.map((r) => r.plan)).size, 'plan')}${checked ? `, <span class="keep">checked ${text(checked)}</span>` : ''}`;
  const open = rows.some((r) => r.commercial === 'no') ? ' open' : '';
  return `<details class="more"${open}><summary><span>License by plan</span><span>${tally}</span></summary><div class="card"><table class="table stack lic"><thead><tr><th>Capability</th><th>Plan</th><th>Commercial use</th><th>Terms</th></tr></thead><tbody>${body}</tbody></table>${terms ? `<p class="lic-src">${terms}</p>` : ''}</div></details>`;
}

const hostChips = (hosts: unknown[]) => hosts.map((h) => `<span class="host">${text(h)}</span>`).join(' ');
const apiHosts = (provider: LoadedCard) => (Array.isArray(provider?.auth?.apiHosts) ? provider.auth.apiHosts.filter((h: unknown) => typeof h === 'string') : []);
/** Where the key goes: the hosts as chips, or that it goes nowhere. */
const keyDestination = (provider: LoadedCard) => (apiHosts(provider).length ? hostChips(apiHosts(provider)) : '<em>no hosts (the key is never sent)</em>');

/** The standard warning for a card that runs community models (`auth.thirdPartyCode`), or nothing. */
function thirdPartyNotice(provider: LoadedCard) {
  return runsThirdPartyCode(provider) ? `<div class="notice warn" role="note"><strong>${text(THIRD_PARTY_CODE_WARNING)}</strong></div>` : '';
}

/**
 * Where an unapproved service came from: the pages its card names, each with its host in plain sight. A card that came
 * with the project is not said to be the agent's.
 */
function unreviewedNotice(provider: LoadedCard, how: string) {
  const sources = (Array.isArray(provider?.sources) ? provider.sources : []).filter((s) => typeof s === 'string');
  const list = sources.length ? `<ul>${sources.map((s) => `<li>${linkWithHost(s, s)}</li>`).join('')}</ul>` : ' <em>no sources listed</em>';
  const title = provider?.layer === 'project' ? 'Written from these pages:' : 'Added by your agent from:';
  return `<div class="notice warn"><strong>${title}</strong>${list}<p>You have not approved this service yet. ${text(how)}</p></div>`;
}

/** A URL as `<host> <path>` in plain sight; text that is not a URL is shown escaped as is. */
function urlInSight(value: unknown) {
  let u = null;
  try {
    u = new URL(String(value));
  } catch {
    u = null;
  }
  if (!u) return `<code>${text(value)}</code>`;
  const rest = `${u.pathname}${u.search}`;
  return `<span class="host">${text(u.host)}</span>${rest && rest !== '/' ? ` <code>${text(rest)}</code>` : ''}${u.protocol !== 'https:' ? ` (${text(u.protocol.replace(':', ''))})` : ''}`;
}

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? String(v));
/** argv shown the way a shell would need it: plain words bare, anything else JSON-quoted. */
function commandLine(command: unknown, args: unknown) {
  const words = [...(Array.isArray(command) ? command : [command]), ...(Array.isArray(args) ? args : args == null ? [] : [args])];
  return words.map((w) => (typeof w === 'string' && /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(w) ? w : JSON.stringify(asText(w)))).join(' ');
}

const codeList = (values: unknown[]) => values.map((v) => `<code>${text(asText(v))}</code>`).join(' ');
const listOf = (v: unknown) => (Array.isArray(v) ? v : v == null ? [] : [v]);

/**
 * The detection fields the security hash covers that choose or run programs (`pixelriver services status`):
 * PATH names, install paths, Windows App Paths names, the --deep version command and the login check.
 * Commands are shown as escaped code. Empty when the card declares none.
 */
function programScope(detect: Record<string, unknown>) {
  const out: string[] = [];
  const bins = listOf(detect.bins);
  if (bins.length) out.push(`looked up on PATH: ${codeList(bins)}`);
  if (isRecord(detect.paths)) {
    for (const [platform, list] of Object.entries(detect.paths)) {
      const paths = listOf(list);
      if (paths.length) out.push(`looked for at (${text(platform)}): ${codeList(paths)}`);
    }
  } else if (detect.paths != null) {
    out.push(`looked for at: ${codeList([detect.paths])}`);
  }
  if (detect.registry != null) {
    const names = isRecord(detect.registry) ? listOf(detect.registry.appPaths) : [detect.registry];
    out.push(`looked up in the Windows App Paths registry key: ${codeList(names.length ? names : [detect.registry])}`);
  }
  if (detect.versionArgs != null || detect.versionRegex != null) {
    const args = detect.versionArgs == null ? [] : detect.versionArgs;
    out.push(`run to read the version (with --deep): <code>${text(`<program> ${commandLine([], args)}`.trim())}</code>${detect.versionRegex != null ? `, output matched by <code>${text(asText(detect.versionRegex))}</code>` : ''}`);
  }
  if (detect.loggedIn != null) {
    const login = isRecord(detect.loggedIn) ? detect.loggedIn : {};
    const files = listOf(login.file ?? login.files);
    if (files.length) out.push(`login checked by these files existing: ${codeList(files)}`);
    if (login.command != null) out.push(`run to check the login (with --deep): <code>${text(commandLine(login.command, []))}</code>`);
    if (!files.length && login.command == null) out.push(`login check: <code>${text(asText(detect.loggedIn))}</code>`);
  }
  return out;
}

/** The longest list of endpoints shown in the line itself; a longer one folds behind "Every endpoint". */
const MAX_INLINE_ENDPOINTS = 3;

/** How an MCP server is reached, said plainly, with the card's own word beside it. */
function transportItem(value: unknown) {
  const code = `<code>${text(asText(value))}</code>`;
  if (value === 'stdio') return `Runs as a helper program on your computer (${code})`;
  if (value === 'http' || value === 'sse' || value === 'streamable-http') return `Connects to a server over the network (${code})`;
  return `Transport: ${code}`;
}

/**
 * A command the card may run (`mcp.command`, with its arguments and the settings it runs with), as a danger notice of
 * its own; '' for a card that runs none. It says "with your key" only for a card that takes a key (`keyed`; by
 * default a card whose sign-in is an API key); any other card's command is named as running on this computer.
 */
export function commandNotice(provider: any, keyed: boolean = provider?.auth?.kind === 'api-key'): string {
  const mcp = isRecord(provider?.mcp) ? provider.mcp : {};
  if (mcp.command == null) return '';
  const settings = mcpEnvText(mcp.env);
  const [head, tail] = keyed
    ? ['This command may be run with your key:', 'It runs on your computer as a helper program.']
    : ['This command may be run on your computer:', 'It runs as a helper program.'];
  return `<div class="notice err" role="alert"><strong>${head}</strong><br><code>${text(commandLine(mcp.command, mcp.args))}</code>${settings ? `<br>with these settings: ${settings}` : ''}<br>${tail} Approve it only if you trust this command.</div>`;
}

/**
 * Everything else the card's security hash covers (what `approveCard` approves), as list items in two groups (`grants`:
 * what approving allows; `limits`: what keyed requests are held to), so an unreviewed card can never be approved for
 * more than the page showed: the check and balance requests, the refused parameters and
 * allowed endpoints (`auth.denyParams`, `auth.pathAllow`), where in the request the key goes, the env vars it may be
 * read from, the key link, an MCP server and its settings (`mcp.env`), a local probe and the programs detection may
 * look up or run. The download hosts and a command the card may run are shown apart (`scopeCard`, `commandNotice`).
 * Both are empty for a card that declares none of these.
 */
function approvalScope(provider: LoadedCard): { grants: string[]; limits: string[] } {
  const auth = isRecord(provider?.auth) ? provider.auth : {};
  const mcp = isRecord(provider?.mcp) ? provider.mcp : {};
  const detect = isRecord(provider?.detect) ? provider.detect : {};
  const items: string[] = [];
  const limits: string[] = [];
  for (const [key, what] of [['check', 'Checking the key'], ['balance', 'Reading the balance']]) {
    const rec = auth[key];
    if (!isRecord(rec)) continue;
    items.push(`<li>${what}: ${text(typeof rec.method === 'string' ? rec.method : 'GET')} ${urlInSight(rec.url)}</li>`);
  }
  const denied = listOf(auth.denyParams);
  if (denied.length) limits.push(`<li>PixelRiver refuses to send these parameters (they could make the provider send data to another address): ${codeList(denied)}</li>`);
  const allowed = listOf(auth.pathAllow);
  if (allowed.length) {
    const shown = allowed.length <= MAX_INLINE_ENDPOINTS ? codeList(allowed) : `${allowed.length} <details class="fold"><summary>Every endpoint</summary><ul>${allowed.map((e) => `<li>${codeList([e])}</li>`).join('')}</ul></details>`;
    limits.unshift(`<li>Keyed requests may call only these endpoints: ${shown}</li>`);
  }
  if (isRecord(auth.headers) && Object.keys(auth.headers).length) {
    items.push(`<li>The key goes in the request header${Object.keys(auth.headers).length > 1 ? 's' : ''}: ${Object.entries(auth.headers).map(([h, v]) => `<code>${text(h)}: ${text(asText(v))}</code>`).join(' ')}</li>`);
  }
  const envs = (Array.isArray(auth.fields) ? auth.fields : []).filter((f) => isRecord(f) && f.env != null).map((f) => f.env);
  if (envs.length) items.push(`<li>PixelRiver may also read this key from the environment variable${envs.length > 1 ? 's' : ''}: ${envs.map((e) => `<code>${text(asText(e))}</code>`).join(' ')}</li>`);
  const keyLinks = (Array.isArray(auth.fields) ? auth.fields : []).filter((f) => isRecord(f) && f.keyUrl != null).map((f) => f.keyUrl);
  if (keyLinks.length) items.push(`<li>Where the user is sent to get a key: ${keyLinks.map((u) => urlInSight(asText(u))).join(' ')}</li>`);
  if (mcp.url != null) items.push(`<li>MCP server: ${urlInSight(mcp.url)}</li>`);
  if (mcp.name != null) items.push(`<li>Shows up in your agent's tool list as <code>${text(asText(mcp.name))}</code></li>`);
  if (mcp.transport != null) items.push(`<li>${transportItem(mcp.transport)}</li>`);
  if (mcp.auth != null) items.push(`<li>${mcp.auth === 'key' ? 'The helper signs in with your key' : `The helper signs in with: <code>${text(asText(mcp.auth))}</code>`}</li>`);
  if (detect.probe != null) {
    const probe = isRecord(detect.probe) && detect.probe.url != null ? detect.probe.url : detect.probe;
    items.push(`<li>PixelRiver may probe this local address to detect the app: ${urlInSight(asText(probe))}</li>`);
  }
  const programs = programScope(detect);
  if (programs.length) items.push(`<li>Programs that may be looked up / run:<ul>${programs.map((p) => `<li>${p}</li>`).join('')}</ul></li>`);
  if (mcp.command == null) {
    if (mcp.args != null) items.push(`<li>MCP arguments: <code>${text(commandLine([], mcp.args))}</code></li>`);
    const settings = mcpEnvText(mcp.env);
    if (settings) items.push(`<li>MCP server settings: ${settings}</li>`);
  }
  return { grants: items, limits };
}

/**
 * The "What you are approving" card: where the key goes (or that no key is stored), where files may come from, and
 * the list of everything else the approval covers, and under it the limits keyed requests are held to.
 */
function scopeCard(provider: LoadedCard, needsKey: boolean) {
  const auth = isRecord(provider?.auth) ? provider.auth : {};
  const rows: string[] = [];
  if (needsKey || auth.kind === 'api-key') rows.push(`<p><strong>This key will only be sent to:</strong> ${keyDestination(provider)}</p>`);
  else rows.push(`<p>${auth.kind == null || auth.kind === 'none' ? '<strong>No key needed.</strong>' : `<strong>Sign-in:</strong> <code>${text(auth.kind)}</code>.`} PixelRiver stores and sends no key for this provider.</p>`);
  const downloads = Array.isArray(auth.downloadHosts) ? auth.downloadHosts : [];
  if (downloads.length) rows.push(`<p>Files may be downloaded from: ${hostChips(downloads.map(asText))}</p>`);
  const { grants, limits } = approvalScope(provider);
  rows.push(grants.length ? `<p><strong>Approving also allows:</strong></p><ul>${grants.join('')}</ul>` : '<p><strong>Approving allows:</strong> nothing beyond what is listed on this page.</p>');
  if (limits.length) rows.push(`<p><strong>Within these limits:</strong></p><ul>${limits.join('')}</ul>`);
  return `<div class="card scope">${rows.join('\n')}</div>`;
}

/** Is there a credential for this provider (one named like it, or recorded for it)? Metadata only: never a value. */
function hasStoredKey(home: string, id: unknown) {
  try {
    return Object.entries(readCredentials(home)).some(([name, meta]) => (isRecord(meta) && typeof meta.provider === 'string' && meta.provider ? meta.provider : name) === id);
  } catch {
    return false;
  }
}

/**
 * What an unreviewed card would replace: the shipped (seed) card of the same id when its `securityHash` differs
 * (the same hash means the same places, so nothing is replaced that matters), and whether a key is already stored
 * for that id. Null when the card is a seed card, is approved, or replaces nothing.
 * @param opts `seeds` is `loadCards().seeds`
 */
export function replacementContext({ home, card, seeds }: { home: string; card: any; seeds?: Map<unknown, any> }): { shipped: any; storedKey: boolean } | null {
  if (!isRecord(card) || card.layer === 'seed' || card.review === 'approved') return null;
  const shipped = seeds instanceof Map ? seeds.get(card.id) : null;
  if (!shipped) return null;
  try {
    if (securityHash(shipped) === securityHash(card)) return null;
  } catch {
    return null;
  }
  return { shipped, storedKey: hasStoredKey(home, card.id) };
}

const noneCell = '<em>none</em>';
const hostCell = (hosts: unknown) => (Array.isArray(hosts) && hosts.length ? hosts.map((h) => `<span class="host">${text(asText(h))}</span>`).join(' ') : noneCell);
const keyLinkCell = (auth: Record<string, unknown>) => {
  const links = (Array.isArray(auth?.fields) ? auth.fields : []).filter((f) => isRecord(f) && f.keyUrl != null).map((f) => urlInSight(asText(f.keyUrl)));
  return links.length ? links.join('<br>') : noneCell;
};
const restrictionCell = (list: unknown, none = 'none') => (Array.isArray(list) && list.length ? codeList(list) : `<em>${none}</em>`);
const checkCell = (auth: Record<string, unknown>) => (isRecord(auth?.check) && auth.check.url != null ? `${text(typeof auth.check.method === 'string' ? auth.check.method : 'GET')} ${urlInSight(auth.check.url)}` : noneCell);
/**
 * A card's `mcp.env` (the non-secret settings a stdio server is registered with, part of the approval hash) as escaped
 * `<code>NAME=value</code>` items in the card's order, or '' when it sets none.
 */
function mcpEnvText(env: unknown) {
  if (!isRecord(env)) return '';
  return Object.entries(env).map(([k, v]) => `<code>${text(k)}=${text(asText(v))}</code>`).join(' ');
}

function mcpCell(mcp: unknown) {
  const m = isRecord(mcp) ? mcp : {};
  const parts = [];
  if (m.url != null) parts.push(urlInSight(m.url));
  if (m.command != null) parts.push(`<code>${text(commandLine(m.command, m.args))}</code>`);
  if (mcpEnvText(m.env)) parts.push(`settings: ${mcpEnvText(m.env)}`);
  const how = ['name', 'transport', 'auth'].filter((k) => m[k] != null).map((k) => `${k}: ${text(asText(m[k]))}`);
  if (parts.length && how.length) parts.push(how.join(', '));
  return parts.length ? parts.join('<br>') : noneCell;
}

/**
 * The warning shown when a card replaces a shipped one: the shipped card's hosts, check request and MCP server next
 * to the new card's (the API hosts always, any other row only where the two differ, the rest named in one line that
 * opens to show their values), and what happens to a key that is already stored.
 */
function replacementNotice(provider: LoadedCard, replaces: ReturnType<typeof replacementContext>) {
  if (!replaces) return '';
  const { shipped, storedKey } = replaces;
  const a = isRecord(shipped.auth) ? shipped.auth : {};
  const b = isRecord(provider?.auth) ? provider.auth : {};
  const rows = [
    { label: 'API hosts (keys go only here)', was: hostCell(a.apiHosts), now: hostCell(b.apiHosts), always: true },
    { label: 'Download hosts', short: 'download hosts', was: hostCell(a.downloadHosts), now: hostCell(b.downloadHosts) },
    { label: 'Refused parameters', short: 'refused parameters', was: restrictionCell(a.denyParams), now: restrictionCell(b.denyParams) },
    { label: 'Allowed endpoints', short: 'allowed endpoints', was: restrictionCell(a.pathAllow, 'any'), now: restrictionCell(b.pathAllow, 'any') },
    { label: 'Runs community models (third-party code)', short: 'third-party code', was: a.thirdPartyCode === true ? 'yes' : 'no', now: b.thirdPartyCode === true ? 'yes' : 'no' },
    { label: 'Key check request', short: 'key check', was: checkCell(a), now: checkCell(b) },
    { label: 'Key link (where you are sent to get a key)', short: 'key link', was: keyLinkCell(a), now: keyLinkCell(b) },
    { label: 'MCP server', short: 'MCP server', was: mcpCell(shipped.mcp), now: mcpCell(provider?.mcp) },
  ];
  const shown = rows.filter((r) => r.always || r.was !== r.now);
  const same = rows.filter((r) => !shown.includes(r));
  const unchanged = same.length ? `<details class="same"><summary>Unchanged: ${same.map((r) => r.short).join(', ')}.</summary><dl class="kv">${same.map((r) => `<div><dt>${r.label}</dt><dd>${r.now}</dd></div>`).join('')}</dl></details>` : '';
  const body = shown.map((r) => `<tr><td>${r.label}</td><td>${r.was}</td><td>${r.now}</td></tr>`).join('');
  const id = text(provider?.id);
  const sentence = storedKey ? `Your stored ${id} key will be sent to the new hosts.` : `A key you store for ${id} will be sent to the new hosts.`;
  return `<div class="notice err" role="alert"><strong>This replaces the built-in ${text(displayName(shipped))} card.</strong> PixelRiver ships a card with this id. This card sends requests to different places:<table class="table stack cmp"><thead><tr><th></th><th>Built-in card</th><th>This card</th></tr></thead><tbody>${body}</tbody></table>${unchanged}<p><strong>${sentence}</strong> Approve only if you wrote this card or trust whoever did.</p></div>`;
}

/** The notice of a service whose card no longer matches the vendor's pages (`pixelriver services check`). */
function staleNotice(stale: { reason: string; at?: string | null } | null | undefined) {
  if (!stale || typeof stale.reason !== 'string' || !stale.reason) return '';
  return `<div class="notice err" role="alert"><strong>This service's card is out of date.</strong> Request a refresh in Agent Chat first.<p class="notice-detail">${text(stale.reason)}${typeof stale.at === 'string' && stale.at ? ` (found ${text(stale.at)})` : ''}</p></div>`;
}

/**
 * What went wrong with the last send, above the field it is about: a plain sentence, or a summary a person can read
 * with "Nothing was saved." and the raw detail under it. `tone` is `err`, or `warn` when the key could not be checked.
 */
function errorNotice(error: string | { summary: string; detail?: string | null } | null, tone: string) {
  if (!error) return '';
  const body = isRecord(error)
    ? `<strong>${text(error.summary)}</strong> Nothing was saved.${error.detail ? `<p class="notice-detail">${text(error.detail)}</p>` : ''}`
    : text(error);
  return `<div class="notice ${tone} has-ic" role="alert" id="err">${iconSvg('alert-circle', 20)}${body}</div>`;
}

const MAX_CAPABILITY_ROWS = 50;
export const STALE_TICK_ERROR = 'Tick the box to approve an out-of-date card.';

/** The consequential part of a long approval, repeated with the final decision and the receipt. */
function decisionScope(provider: LoadedCard, keyed: boolean) {
  const mcp = isRecord(provider?.mcp) ? provider.mcp : null;
  const helper = mcp?.command != null ? `Helper <code>${text(commandLine(mcp.command, mcp.args))}</code>.` : '';
  const hosts = keyed ? `Key destination · ${keyDestination(provider)}.` : 'No key is stored or sent.';
  return [hosts, helper].filter(Boolean).join(' ');
}

/** "What it provides": a disclosure (no script) with one row per capability; '' for a card that lists none. */
function capabilitySection(provider: LoadedCard) {
  const caps = (Array.isArray(provider?.capabilities) ? provider.capabilities : []).filter(isRecord);
  if (caps.length === 0) return '';
  const rows = caps
    .slice(0, MAX_CAPABILITY_ROWS)
    .map((c) => `<tr><td><code>${text(c.id)}</code></td><td data-label="Kind">${text(c.kind)}</td><td data-label="Surface">${text(c.surface ?? '')}</td><td data-label="Docs">${typeof c.docs === 'string' ? linkWithHost(c.docs, 'Docs', ' at ', 'Docs for ' + c.id) : ''}</td></tr>`)
    .join('');
  const more = caps.length > MAX_CAPABILITY_ROWS ? `<p class="muted">… and ${caps.length - MAX_CAPABILITY_ROWS} more.</p>` : '';
  return `<details class="more"><summary><span>What it provides</span><span>${caps.length} ${caps.length === 1 ? 'capability' : 'capabilities'}</span></summary><div class="card"><table class="table stack"><thead><tr><th>Capability</th><th>Kind</th><th>Surface</th><th>Docs</th></tr></thead><tbody>${rows}</tbody></table>${more}</div></details>`;
}

/** Where a service that is not approved yet came from, in one sentence. */
function originSentence(provider: LoadedCard) {
  if (provider?.layer === 'project') return 'This service came with the project.';
  if (provider?.origin === 'agent') return `Your agent wrote this service from ${text(displayName(provider))}'s own pages.`;
  return 'PixelRiver does not ship this service: it was added on this computer.';
}

/**
 * Connect, in every variant. `needsKey` adds the key fields (and the plan, when the card lists plans); `needsApproval`
 * adds what approving allows and the `Not now` button. The order is fixed: what it is, the dangers, what approving
 * allows, the key, the decision. A reviewed service that needs a key is one card with the button `Check and save`; a
 * service that needs both is two numbered parts under one send (`Approve and save`); one that needs no key is the
 * first part alone (`Approve <name>`). Studio also offers `Not now` for a reviewed service so the creator can return
 * to their game without a key. `Not now` posts `decline=1`. The page is self-contained (inline CSS, no script,
 * no image), every card string is escaped, and it never holds a key value: the password fields are always empty.
 *
 * `error` is a sentence, or `{ summary, detail }` from a key check; `unverified` (the key could not be checked) adds
 * the "store as unverified" tick box; `plan` pre-selects a plan; `replaces` (from `replacementContext`) adds the
 * warning about a card that replaces a shipped one; `stale` (the record of `pixelriver services check`, when it
 * applies to this card) adds the out-of-date notice and its required tick box (`acceptStale=1`); `expiresAt` (the
 * page's `ctx.expiresAt`) says until when the page stays open; `testStore` (default: this process's test key store
 * file, if one is active) adds a notice that keys go to a plain file instead of the system key store.
 */
export function renderConnectPage({ provider, credentialName, needsKey = false, needsApproval = false, token, error = null, unverified = false, plan = null, replaces = null, stale = null, expiresAt = null, testStore = activeTestStore(), fromStudio = false }: {
    provider: any; credentialName?: string; needsKey?: boolean; needsApproval?: boolean; token: string;
    error?: string | { summary: string; detail?: string | null } | null; unverified?: boolean; plan?: string | null;
    replaces?: { shipped: any; storedKey: boolean } | null; stale?: { reason: string; at?: string | null } | null;
    expiresAt?: string | null; testStore?: string | null; fromStudio?: boolean;
  }): string {
  const name = displayName(provider);
  const both = needsKey && needsApproval;
  const fields: Record<string, unknown>[] = needsKey && Array.isArray(provider?.auth?.fields) ? provider.auth.fields.filter(isRecord) : [];
  const plans: Record<string, unknown>[] = needsKey ? (Array.isArray(provider?.plans) ? provider.plans : []).filter((p: unknown) => isRecord(p) && typeof p.id === 'string') : [];
  const stored = `Store as <code>${text(credentialName)}</code> in ${testStore ? 'the test key store' : 'your system key store'}. PixelRiver never shows the key to your agent.`;
  const outOfDate = needsApproval ? staleNotice(stale) : '';

  // what it is
  const parts = [`<style>${CONNECT_CSS}</style>`, `<h1>Connect ${text(name)}</h1>`];
  if (needsApproval) parts.push(`<p class="lead">${originSentence(provider)} Read what it may do before you approve it. Provider id <code>${text(provider?.id)}</code>. The decision is at the end of this page.</p>`);
  else parts.push(`<p class="lead">${String(provider?.id ?? '') !== String(credentialName ?? '') ? `Provider id <code>${text(provider?.id)}</code>. ` : ''}${stored}</p>`);

  // the dangers: red first, then amber
  if (needsApproval) parts.push(outOfDate, replacementNotice(provider, replaces), commandNotice(provider, needsKey || provider?.auth?.kind === 'api-key'));
  if (needsKey && typeof testStore === 'string' && testStore) {
    parts.push(`<div class="notice warn" role="note"><strong>Test key store.</strong> This run saves keys in a plain file (<code>${text(testStore)}</code>), not in your system key store. Paste no real key here.</div>`);
  }
  if (needsApproval) parts.push(unreviewedNotice(provider, needsKey ? 'Saving a key below approves everything listed here.' : 'Approving allows everything listed here.'));
  parts.push(thirdPartyNotice(provider));

  // what approving allows
  if (needsApproval) {
    parts.push(`<h2>${both ? '<span class="step-n">1</span>' : ''}What you are approving</h2>`, scopeCard(provider, needsKey), licenseSection(provider), capabilitySection(provider));
  }

  // the key, and the decision
  const tone = unverified ? 'warn' : 'err';
  if (both) parts.push('<h2><span class="step-n">2</span>Your key</h2>', `<p class="key-note">${stored}</p>`);
  if (!both) parts.push(errorNotice(error, tone));
  const form = ['<form method="post" autocomplete="off">', `<input type="hidden" name="token" value="${attr(token)}">`, `<input type="hidden" name="card" value="${attr(securityHash(provider))}">`];
  if (needsKey && !needsApproval) form.push(`<div class="card-head strip dest">${iconSvg('lock', 16)}<strong>This key will only be sent to:</strong> ${keyDestination(provider)}</div>`);
  if (both) form.push(errorNotice(error, tone));
  fields.forEach((f, i) => {
    const label = typeof f.label === 'string' && f.label ? f.label : String(f.name);
    const again = 'Paste the key again: PixelRiver never keeps it in the page.';
    const retry = !error ? '' : tone === 'err' ? `<p class="field-error">${iconSvg('alert-circle', 16)}<span>${again}</span></p>` : `<p class="field-hint">${again}</p>`;
    const hint = typeof f.keyUrl === 'string' ? `<p class="field-hint">${linkWithHost(f.keyUrl, 'Get a key', ' at ')}</p>` : '';
    const fieldError = error && error !== STALE_TICK_ERROR;
    form.push(`<div class="field"><label for="f${i}">${text(label)}</label><input type="password" class="input" id="f${i}" name="f.${attr(f.name)}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste it here"${fieldError && tone === 'err' ? ' aria-invalid="true"' : ''}${fieldError && i === 0 ? ' aria-describedby="err" autofocus' : ''} required>${retry}${hint}</div>`);
  });
  if (plans.length) {
    const options = [`<option value="unsure"${plan ? '' : ' selected'}>Not sure</option>`]
      .concat(plans.map((p) => `<option value="${attr(p.id)}"${plan === p.id ? ' selected' : ''}>${textNoMarkup(typeof p.label === 'string' && p.label ? p.label : p.id)}</option>`))
      .join('');
    form.push(`<div class="field"><label for="plan">Your plan</label><select name="plan" id="plan" class="input">${options}</select><p class="field-hint">The plan decides which license applies to what you make.</p></div>`);
  }
  if (needsKey && unverified) {
    form.push('<label class="check"><input type="checkbox" name="storeUnverified" value="1"> <span>Store as unverified: PixelRiver could not confirm this key works. Tick this to save it anyway.</span></label>');
  }
  if (needsApproval) form.push(`<p class="key-note"><strong>${replaces ? 'Replacement for ' : ''}${text(provider.id)}</strong> · ${decisionScope(provider, needsKey || provider?.auth?.kind === 'api-key')} Approval alone does not authorize spending.</p>`);
  if (outOfDate) {
    form.push(`<p class="field-hint">Choose Not now to stop. In Agent Chat, request a refreshed card for <code>${text(provider.id)}</code> and a new approval page.</p>`);
    form.push(`<label class="check"><input type="checkbox" name="acceptStale" value="1" required${error === STALE_TICK_ERROR ? ' aria-describedby="err" autofocus' : ''}> <span>I understand this card is out of date and may be wrong.</span></label>`);
  }
  const submit = (label: string) => `<button class="btn btn-primary btn-touch btn-submit" type="submit">${label}</button>`;
  const decline = '<button class="btn btn-touch" type="submit" name="decline" value="1" formnovalidate>Not now</button>';
  if (needsApproval) {
    form.push(`<div class="actions">${submit(needsKey ? 'Approve and save' : `Approve ${text(name)}`)}${decline}<p class="actions-note">Not now approves nothing and stores nothing.</p></div></form>`);
  } else {
    form.push(`<div class="actions">${submit('Check and save')}${fromStudio ? decline : ''}<p class="actions-note">${apiHosts(provider).length ? `Sent only to ${hostChips(apiHosts(provider))}. ` : ''}The check takes a few seconds.</p></div></form>`);
  }
  parts.push(`<div class="card">${form.join('\n')}</div>`);
  if (!needsApproval) parts.push(licenseSection(provider));

  const closes = needsKey
    ? `This page closes after one save.${text(closesAtSentence(expiresAt, 'save a key'))} PixelRiver checks the key with ${text(name)} before it stores it.`
    : `This page closes after you answer.${text(closesAtSentence(expiresAt, 'approve the card'))} Closing the tab approves nothing.`;
  parts.push(`<p class="footnote">${closes}</p>`);
  const at = closesAtText(expiresAt);
  return htmlPage({ title: `PixelRiver: ${needsKey ? 'connect' : 'approve'} ${namedWithId(provider)}`, body: parts.filter(Boolean).join('\n'), foot: at ? `Open until ${text(at)}${/^\d\d:\d\d$/.test(at) ? ' today' : ''}` : null });
}

/**
 * Connect for a key (the `key` page kind): the key fields, and for a service the owner has not approved yet everything
 * approving allows first, because saving a key there approves it.
 */
export function renderKeyPage(options: Omit<Parameters<typeof renderConnectPage>[0], 'needsKey' | 'needsApproval'> & { credentialName: string }): string {
  return renderConnectPage({ ...options, needsKey: true, needsApproval: options.provider?.review !== 'approved' });
}

/**
 * Connect for an approval alone (`pixelriver services approve <id>`, the `approve` page kind): everything the approval
 * hash covers, the card's sources, capabilities and license terms, and the decision. The form carries the card's
 * security hash so the page can tell when the card changed after it was drawn.
 */
export function renderApprovePage({ provider, token, error = null, replaces = null, stale = null, expiresAt = null }: { provider: any; token: string; error?: string | null; replaces?: { shipped: any; storedKey: boolean } | null; stale?: { reason: string; at?: string | null } | null; expiresAt?: string | null }): string {
  return renderConnectPage({ provider, needsKey: false, needsApproval: true, token, error, replaces, stale, expiresAt });
}

/**
 * A closing screen of Connect: the icon tile, an optional eyebrow, the heading, one lead paragraph, an optional body
 * and the sentence every closing screen ends with. `variant` is the closing component's class (`k-warn`, `k-err`,
 * `k-closed`, or none for green); `lead` and `body` are HTML this file built. With `draw`, the last stroke of the icon
 * (the shackle of the lock, the tick of the shield) draws itself once.
 */
function closingPage({ title, variant = '', icon, draw = false, eyebrow = '', heading, lead, body = '' }: { title: string; variant?: string; icon: string; draw?: boolean; eyebrow?: string; heading: string; lead: string; body?: string }) {
  const glyph = iconSvg(icon, 28);
  const at = glyph.lastIndexOf('<path ');
  return htmlPage({
    title,
    body: `<style>${CLOSING_CSS}</style><section class="closing${variant ? ` ${variant}` : ''}"><div class="closing-icon">${draw ? `${glyph.slice(0, at)}<path class="draw" ${glyph.slice(at + 6)}` : glyph}</div>${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}<h1>${heading}</h1><p class="closing-lead">${lead}</p>${body ? `<div class="closing-body">${body}</div>` : ''}${CLOSING_NEXT}</section>`,
  });
}

/** The page shown after an approval. */
export function renderApprovedPage({ provider }: { provider: LoadedCard }) {
  return closingPage({
    title: `PixelRiver: ${namedWithId(provider)} approved`,
    icon: 'shield',
    draw: true,
    heading: `Approved: ${text(displayName(provider))}`,
    lead: `${decisionScope(provider, provider.auth?.kind === 'api-key')} Only the listed actions are approved. Changes to this scope require approval again.`,
    body: `<dl class="kv"><div><dt>Provider id</dt><dd><code>${text(provider?.id)}</code></dd></div></dl><details class="same"><summary>What ends this approval</summary><p class="muted">The approval ends if the hosts of the service, request headers, check or balance requests, MCP command or settings, or detection programs change; you will be asked again.</p></details>`,
  });
}

/**
 * The page shown after `Not now`: nothing was stored and nothing was approved.
 */
export function renderDeclinedPage({ provider, fromStudio = false }: Pick<Parameters<typeof renderConnectPage>[0], 'provider' | 'fromStudio'>): string {
  if (fromStudio) return closingPage({
    title: 'PixelRiver · No key added',
    variant: 'k-closed',
    icon: 'lock',
    heading: 'No key added',
    lead: 'Your connections are unchanged. Close this tab to return to Studio.',
  });
  return closingPage({
    title: `PixelRiver: ${namedWithId(provider)} not approved`,
    variant: 'k-closed',
    icon: 'lock',
    heading: 'Nothing was approved',
    lead: `No key was stored and nothing may run. Your agent goes on without ${text(displayName(provider))}, or asks again later.`,
  });
}

/**
 * The page shown after a key was stored: where it is, the plan, the fingerprint, what the check reported and the
 * license for the plan (and, unless the account's credit or balance is shown, that a valid key proves no credit). A
 * key that could not be checked is shown as saved, not as connected, and with no green on the
 * screen.
 */
export function renderConnectedPage({ provider, credentialName, result }: { provider: any; credentialName: string; result: { state: string; plan?: string | null; extract?: object; fingerprint?: string } }) {
  const name = text(displayName(provider));
  const plan = result?.plan ?? null;
  const valid = result?.state === 'valid';
  const kv = [`<div><dt>Stored as</dt><dd><code>${text(credentialName)}</code></dd></div>`];
  if (plan) kv.push(`<div><dt>Plan</dt><dd>${text(planLabel(provider, plan))}</dd></div>`);
  if (result?.fingerprint) kv.push(`<div><dt>Fingerprint</dt><dd><code>${text(result.fingerprint)}</code></dd></div>`);
  kv.push(`<div><dt>Check</dt><dd>${valid ? '<span class="pill k-acc">Valid</span>' : '<span class="pill k-warn">Not checked</span>'}</dd></div>`);
  const extract = isRecord(result?.extract) ? Object.entries(result.extract) : [];
  if (extract.length) kv.push(`<div><dt>Account</dt><dd>${extract.map(([k, v]) => `${text(k)}: ${text(v)}`).join('<br>')}</dd></div>`);
  const body = [`<dl class="kv">${kv.join('')}</dl>`];
  const rows = licenseRows(provider, plan);
  if (rows.length) {
    body.push(`<h2>${plan ? 'License for your plan' : 'License by plan'}</h2>`);
    const planCell = (r: LicenseRow) => (plan ? '' : `<td data-label="Plan">${r.plan === '*' ? 'Any plan' : text(planLabel(provider, r.plan))}</td>`);
    body.push(`<table class="table stack"><thead><tr><th>Capability</th>${plan ? '' : '<th>Plan</th>'}<th>Commercial use</th><th>Terms</th></tr></thead><tbody>${rows.map((r) => `<tr><td><code>${text(r.capability)}</code></td>${planCell(r)}<td data-label="Commercial use">${commercialPill(r.commercial, valid)}</td><td data-label="Terms">${text(r.summary)}</td></tr>`).join('')}</tbody></table>`);
  }
  if (valid && !extract.some(([k, v]) => /credit|balance/i.test(k) && typeof v === 'number' && Number.isFinite(v))) body.push(`<p class="footnote">"Valid" means ${name} accepted the key; it does not mean the account has credit.</p>`);
  if (!valid) body.push(`<p class="footnote">Check later with <code>pixelriver keys test ${text(credentialName)}</code>. Available credit is unknown.</p>`);
  body.push('<p class="footnote">Saving a key does not authorize spending.</p>');
  return closingPage({
    title: `PixelRiver: ${namedWithId(provider)} ${valid ? 'connected' : 'saved, check pending'}`,
    variant: valid ? '' : 'k-warn',
    icon: valid ? 'lock' : 'alert',
    draw: valid,
    eyebrow: valid ? 'Key saved' : 'Check pending',
    heading: valid ? `Connected: ${name}` : `Saved, not checked: ${name}`,
    lead: valid
      ? `${name} accepted the key. It is in your system key store. Your agent can use it and never sees it.`
      : `PixelRiver stored the key but could not confirm whether ${name} accepts it.`,
    body: body.join('\n'),
  });
}

/**
 * The closing screen of a Connect page that can no longer do its job (the card changed, is gone, or may not be
 * approved here): what happened, an optional code on a line of its own, and the commands that open a new page, each in
 * a block of its own under the name of its shell (a click selects the whole command), with where to run them. `tone` is `warn` (amber) or `error` (red); every string is plain text.
 */
export function renderConnectStoppedPage({ title, lead, tone = 'warn', code = null, intro = null, commands = [], note = null }: {
    title: string; lead: string; tone?: 'warn' | 'error'; code?: string | null; intro?: string | null;
    commands?: Array<{ label: string; text: string }>; note?: string | null;
  }): string {
  const body = [
    code ? `<p class="muted">Code: ${text(code)}</p>` : '',
    commands.length && intro ? `<p>${text(intro)}</p>` : '',
    ...commands.map((c, i) => `<label class="eyebrow" for="cmd-${i}">${text(c.label)}</label><textarea id="cmd-${i}" rows="3" readonly spellcheck="false">${textNoMarkup(c.text)}</textarea>`),
    commands.length ? '<p class="closing-hint">Select the command for your shell with Ctrl+A or ⌘A. Copy it into your own terminal. Keep it out of chat.</p>' : '',
    note ? `<div class="notice warn">${text(note)}</div>` : '',
  ].join('');
  return closingPage({ title: `PixelRiver: ${title}`, variant: tone === 'error' ? 'k-err' : 'k-warn', icon: 'alert', heading: text(title), lead: text(lead), body });
}
