// The correctness review's embedded rules: functions whose text ships. review-workflow.mts copies each one by its own
// source text (Function.prototype.toString) into both Workflow scripts (the per-round review-workflow.js and the
// shipped plugin/workflows/review.js), so the scripts and the CLI can never disagree. Node strips a .mts file's types
// by blanking them with spaces, so a typed function would ship the gaps: these stay JavaScript, typed by
// review-workflow.page.d.mts beside them and checked by tsconfig.page.json. They use no imports and no outer names
// except each other, and nothing the Workflow runtime forbids (Date.now, Math.random, new Date()); review-workflow.mts
// re-exports them.

/**
 * The decision rule (embedded). A finding is kept unless both skeptics refute it: any confirmation keeps it, two
 * refutations (and no confirmation) refute it, and anything else is unverified, because a skeptic with no answer
 * (null, or the verdict "unverified") never counts as a refutation.
 */
export const decideFinding = function decideFinding(skeptics) {
  const verdicts = (Array.isArray(skeptics) ? skeptics : []).map((s) => (s && (s.verdict === 'confirmed' || s.verdict === 'refuted') ? s.verdict : 'unverified'));
  if (verdicts.includes('confirmed')) return 'kept';
  if (verdicts.filter((v) => v === 'refuted').length >= 2) return 'refuted';
  return 'unverified';
};

/**
 * How much two finding titles share (embedded): the shared words (3+ letters, common words left out) over the smaller
 * title's word count, 0 to 1.
 */
export const titleOverlap = function titleOverlap(a, b) {
  const STOP = new Set(['the', 'and', 'for', 'not', 'with', 'when', 'that', 'this', 'from', 'are', 'was', 'can', 'but', 'its', 'into', 'after', 'before', 'then', 'than', 'has', 'have', 'does', 'one']);
  const words = (s) => new Set((String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w)));
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n += 1;
  return n / Math.min(A.size, B.size);
};

/**
 * Merge the same bug reported by more than one lens (embedded): same file, lines at most 3 apart (or unknown), and
 * titles sharing at least half of their words. The more severe copy is kept, with both lenses named ("input+rules").
 * A candidate that repeats one of `existing` (an earlier run's findings) is dropped. Distinct bugs on nearby lines
 * stay apart: a missed merge costs two skeptics, a wrong merge loses a bug (similarPairs warns about the near misses).
 */
export const dedupeFindings = function dedupeFindings(candidates, existing) {
  const fileOf = (f) => String((f && f.file) || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const lineOf = (f) => (f && Number.isInteger(f.line) && f.line > 0 ? f.line : 0);
  const same = (a, b) => {
    if (fileOf(a) !== fileOf(b)) return false;
    const la = lineOf(a);
    const lb = lineOf(b);
    if (la && lb && Math.abs(la - lb) > 3) return false;
    return titleOverlap(a.title, b.title) >= 0.5;
  };
  const rank = { major: 0, medium: 1, minor: 2 };
  const unique = [];
  let duplicates = 0;
  for (const c of candidates || []) {
    if (!c) continue;
    if ((existing || []).some((e) => same(e, c))) {
      duplicates += 1;
      continue;
    }
    const i = unique.findIndex((u) => same(u, c));
    if (i < 0) {
      unique.push({ ...c });
      continue;
    }
    duplicates += 1;
    const u = unique[i];
    const lens = [...new Set([...String(u.lens || '').split('+'), ...String(c.lens || '').split('+')].filter(Boolean))].join('+');
    const winner = (rank[c.severity] ?? 1) < (rank[u.severity] ?? 1) ? c : u;
    unique[i] = lens ? { ...winner, lens } : { ...winner };
  }
  return { unique, duplicates };
};

/**
 * Findings that may be one bug but were not merged (embedded): the same file, lines more than 3 apart, titles sharing
 * at least half of their words. Only a warning for the builder: nothing merges automatically.
 * @returns id pairs, in the findings' order
 */
export const similarPairs = function similarPairs(findings) {
  const fileOf = (f) => String((f && f.file) || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const list = (findings || []).filter((f) => f && f.id && fileOf(f) && fileOf(f) !== '(none)');
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      if (fileOf(a) !== fileOf(b) || !(Number.isInteger(a.line) && Number.isInteger(b.line) && Math.abs(a.line - b.line) > 3)) continue;
      if (titleOverlap(a.title, b.title) >= 0.5) out.push([String(a.id), String(b.id)]);
    }
  }
  return out;
};

/**
 * One finder's finding in the result's shape (embedded): known severity (else medium), forward slashes, a positive
 * line or null, texts trimmed and cut to a size the recorder can copy. It never loses a finding that says something:
 * no file is "(none)" (a promise no code keeps), no evidence or no scenario is "(none given)", no title is the
 * scenario's start; so whatever it returns passes `validateResult`. Only a finding with neither a title nor a scenario
 * comes back with an empty title (the workflow drops it with a note).
 */
export const normalizeFinding = function normalizeFinding(f, lens) {
  const clip = (s, n) => {
    const t = String(s == null ? '' : s).replace(/\r\n?/g, '\n').trim();
    return t.length > n ? `${t.slice(0, n - 3)}...` : t;
  };
  const line = Number(f && f.line);
  const scenario = clip(f && f.scenario, 700);
  const title = clip(f && f.title, 160).replace(/\s+/g, ' ') || clip(scenario.replace(/\s+/g, ' '), 120);
  return {
    severity: ['major', 'medium', 'minor'].includes(f && f.severity) ? f.severity : 'medium',
    file: clip(f && f.file, 200).replace(/\\/g, '/').replace(/^\.\//, '') || '(none)',
    line: Number.isInteger(line) && line > 0 ? line : null,
    title,
    scenario: scenario || (title ? '(none given)' : ''),
    evidence: clip(f && f.evidence, 900) || '(none given)',
    lens,
  };
};

/**
 * Ids for new findings (embedded): `R<round>-<nn>`, most severe first, numbered after the highest id in `existing`.
 */
export const assignIds = function assignIds(findings, round, existing) {
  const rank = { major: 0, medium: 1, minor: 2 };
  let n = 0;
  for (const e of existing || []) {
    const m = /-(\d+)$/.exec(String((e && e.id) || ''));
    if (m) n = Math.max(n, Number(m[1]));
  }
  const sorted = [...(findings || [])].sort((a, b) => (rank[a.severity] ?? 1) - (rank[b.severity] ?? 1) || String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0));
  return sorted.map((f) => {
    n += 1;
    return { id: `R${round}-${String(n).padStart(2, '0')}`, ...f };
  });
};

/**
 * The result's counts (embedded).
 */
export const countFindings = function countFindings(findings) {
  const out = { findings: 0, kept: 0, refuted: 0, unverified: 0 };
  for (const f of findings || []) {
    out.findings += 1;
    if (f && f.status === 'kept') out.kept += 1;
    else if (f && f.status === 'refuted') out.refuted += 1;
    else out.unverified += 1;
  }
  return out;
};

/**
 * Split items into at most `slots` batches of near-equal size, in order (embedded): how a round fits its skeptics into
 * the agent cap without leaving any finding unchecked (10 items in 4 slots: 3, 3, 2, 2).
 */
export const planBatches = function planBatches(items, slots) {
  const list = Array.isArray(items) ? items : [];
  const n = Math.max(1, Math.min(list.length, Math.floor(Number(slots)) || 1));
  const out = [];
  let at = 0;
  for (let b = 0; b < n && at < list.length; b += 1) {
    const size = Math.ceil((list.length - at) / (n - b));
    out.push(list.slice(at, at + size));
    at += size;
  }
  return out;
};

/**
 * One skeptic agent's time box in minutes (embedded): `perFinding` for each of its `count` findings, never more than the
 * whole review's box, at least 1. The only box that agent is given, so a batch never sees two that disagree.
 */
export const skepticBox = function skepticBox(count, perFinding, whole) {
  return Math.max(1, Math.min(whole, perFinding * count));
};

/**
 * A short fingerprint of a JSON value (embedded): two 32-bit FNV-style hashes and the length of its canonical text
 * (keys sorted, null and undefined keys left out). The plugin workflow compares the packet reader's copy of the input
 * with the digest the CLI wrote, so a copy that changed anything never runs. Not a security check.
 */
export const digestOf = function digestOf(value) {
  const canon = (v) => {
    if (Array.isArray(v)) return '[' + v.map((x) => canon(x === undefined ? null : x)).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined && v[k] !== null).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  };
  const s = canon(value);
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
    b = (b ^ (b >>> 15)) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0') + '-' + s.length;
};

/**
 * The plugin workflow's args (embedded): `{ packet, round, recheck, game }` as given (`root` is read as `game`), the
 * same object as JSON text (a common way agents pass args, once or twice encoded), or a plain string (a round folder
 * path, a round such as "3" or "r3", and "recheck"). Missing parts are null or false.
 */
export const readArgs = function readArgs(args) {
  const out = { packet: null, round: null, recheck: false, game: null };
  const roundOf = (v) => {
    const m = /^\s*(?:--round[=\s]+)?r?(\d{1,2})\s*$/i.exec(String(v == null ? '' : v));
    return m && Number(m[1]) >= 1 ? Number(m[1]) : null;
  };
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    if (typeof args.packet === 'string' && args.packet.trim()) out.packet = args.packet.trim();
    const game = typeof args.game === 'string' && args.game.trim() ? args.game : args.root;
    if (typeof game === 'string' && game.trim()) out.game = game.trim();
    out.round = roundOf(args.round);
    out.recheck = args.recheck === true || String(args.recheck).toLowerCase() === 'true';
    return out;
  }
  if (typeof args !== 'string') return out;
  let s = args.trim();
  // JSON text: an object, or a string holding one (or a quoted path); text that does not parse is read as plain words
  if (/^[{"]/.test(s)) {
    let parsed;
    try {
      parsed = JSON.parse(s);
    } catch {
      parsed = undefined;
    }
    if ((parsed && typeof parsed === 'object' && !Array.isArray(parsed)) || (typeof parsed === 'string' && parsed.trim() !== s)) return readArgs(parsed);
  }
  const rc = /(?:^|\s)--?recheck(?=\s|$)|(?:^|\s)recheck(?=\s|$)/i;
  if (rc.test(s)) {
    out.recheck = true;
    s = s.replace(rc, ' ').trim();
  }
  if (/[\\/]/.test(s) || /\.json$/i.test(s)) out.packet = s.replace(/^"(.*)"$/, '$1');
  else out.round = roundOf(s);
  return out;
};

/**
 * A path with forward slashes and no trailing slash (embedded); a drive root keeps its slash, a POSIX root is "/",
 * nothing is "".
 */
export const slashPath = function slashPath(p) {
  const t = String(p == null ? '' : p).trim().replace(/\\/g, '/');
  const s = t.replace(/\/+$/, '');
  if (!s) return t ? '/' : '';
  return /^[A-Za-z]:$/.test(s) ? s + '/' : s;
};

/**
 * Whether a path is absolute (embedded): a drive letter and a slash, or a leading slash or backslash (POSIX, UNC).
 */
export const isAbsolutePath = function isAbsolutePath(p) {
  return typeof p === 'string' && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(p.trim());
};

/**
 * Whether two absolute paths name the same folder (embedded): slashes and a trailing slash aside, case-insensitive
 * (Windows and macOS ignore case; elsewhere a false match only lets a run go on with the folder it was given).
 */
export const samePath = function samePath(a, b) {
  const x = slashPath(a).toLowerCase();
  return Boolean(x) && x === slashPath(b).toLowerCase();
};

/**
 * The game's folder of an absolute round path (embedded): `<root>/.pixelriver/review/r<N>`, or a JSON file in it, gives
 * `<root>`; any other path gives null.
 */
export const reviewRootOf = function reviewRootOf(p) {
  if (!isAbsolutePath(p)) return null;
  const m = /^(.*?)\/\.pixelriver\/review\/r\d{1,2}(?:\/[^/]+\.json)?$/i.exec(slashPath(p));
  return m ? slashPath(m[1] || '/') : null;
};

/**
 * The line every agent of a review run gets (embedded): the game's absolute folder, and no other game. Workflow agents
 * start in the session's folder, which need not be the game's, and a relative .pixelriver/... there is another game's.
 */
export const gameLine = function gameLine(root) {
  return 'The game is at ' + root + ': cd there first; never search for another .pixelriver folder (one anywhere else is another game).';
};

/**
 * A path as one shell word in a command a prompt gives (embedded): double quotes, or single quotes when it holds $, a
 * backtick, a double quote or a backslash (no shell expands inside those) and no single quote of its own.
 */
export const quoted = function quoted(s) {
  const special = ['$', String.fromCharCode(96), '"', String.fromCharCode(92)].some((c) => s.includes(c));
  return special && !s.includes("'") ? "'" + s + "'" : '"' + s + '"';
};

/**
 * Check the packet reader's copy of a round's input (embedded): its digest, its schema, and that it is the input that
 * was asked for (review or recheck, the round). Returns what is wrong, or null.
 */
export const checkInput = function checkInput(input, want) {
  const w = want || {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'the packet input is not a JSON object';
  const { digest, ...rest } = input;
  if (typeof digest !== 'string' || digestOf(rest) !== digest) return 'the packet reader\'s copy of the input does not match its digest, so nothing ran';
  if (input.schema !== 1) return 'the packet input has schema ' + JSON.stringify(input.schema) + ', and this workflow reads schema 1 (make the packet again with this PixelRiver version)';
  const kind = w.recheck ? 'recheck' : 'review';
  if (input.kind !== kind) return 'the packet input is a ' + input.kind + ' input, and a ' + kind + ' was asked for';
  if (w.round && input.round !== w.round) return 'the packet input is for round ' + input.round + ', and round ' + w.round + ' was asked for';
  return null;
};

/**
 * Hold a review config to the caps (embedded; both scripts pass their CAPS literal). The wrong number of lenses or
 * skeptic angles is a problem and nothing runs; maxAgents outside minAgents..maxAgents and maxPerLens outside
 * 1..maxPerLens are clamped, and each clamp is said. The digest cannot guard this: anyone can recompute it.
 */
export const boundCaps = function boundCaps(config, caps) {
  const c = config && typeof config === 'object' ? config : {};
  const count = (v) => (Array.isArray(v) ? v.length : 0);
  if (count(c.lenses) !== caps.lenses || count(c.skeptics) !== caps.skeptics) {
    return { config: c, clamped: [], problem: 'the review config has ' + count(c.lenses) + ' finder lens(es) and ' + count(c.skeptics) + ' skeptic angle(s), and a review runs exactly ' + caps.lenses + ' and ' + caps.skeptics };
  }
  const clamped = [];
  const fit = (key, lo, hi, fallback) => {
    const v = c[key];
    const n = Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
    if (n !== v) clamped.push('the review config asks for ' + key + ' ' + JSON.stringify(v === undefined ? null : v) + ', outside ' + lo + '-' + hi + ': this run uses ' + n);
    return n;
  };
  const maxAgents = fit('maxAgents', caps.minAgents, caps.maxAgents, caps.defaultAgents);
  const maxPerLens = fit('maxPerLens', 1, caps.maxPerLens, caps.maxPerLens);
  return { config: Object.assign({}, c, { maxAgents, maxPerLens }), clamped, problem: null };
};

/**
 * What is wrong with an orchestration record `{ mode, agents, fallbackReason }` (embedded): mode workflow, subagents or
 * single; agents a positive integer (1 for a single agent); a fallback reason for anything but a workflow.
 */
export const orchestrationProblems = function orchestrationProblems(o) {
  const MODES = ['workflow', 'subagents', 'single'];
  if (!o || typeof o !== 'object' || Array.isArray(o)) return ['orchestration, when given, must be { "mode", "agents", "fallbackReason" }'];
  const errors = [];
  if (!MODES.includes(o.mode)) errors.push('orchestration.mode must be ' + MODES.join(', ') + ' (got ' + JSON.stringify(o.mode) + ')');
  if (!Number.isInteger(o.agents) || o.agents < 1 || o.agents > 1000) errors.push('orchestration.agents must be how many agents ran, a positive integer (got ' + JSON.stringify(o.agents) + ')');
  else if (o.mode === 'single' && o.agents !== 1) errors.push('orchestration.agents is ' + o.agents + ', but a single-agent review is 1 agent');
  if (!(o.fallbackReason === null || o.fallbackReason === undefined || typeof o.fallbackReason === 'string')) errors.push('orchestration.fallbackReason must be a string or null');
  else if (o.mode !== 'workflow' && MODES.includes(o.mode) && !String(o.fallbackReason == null ? '' : o.fallbackReason).trim()) errors.push('orchestration.fallbackReason must say why the review ran as ' + (o.mode === 'single' ? 'a single agent' : 'subagents') + ' and not a workflow (e.g. "workflows not opted in")');
  return errors;
};

/**
 * Check a review result against its fixed shape (embedded, so the workflows check it before any reviewer starts and
 * again before the recorder writes it, with the very rules `pixelriver review log` applies): `{ round, range: { from, to },
 * findings: [{ id, severity, file, line, title, scenario, evidence, status, skeptics: [{ verdict, reason }] }], counts }`,
 * plus the optional `lens` per finding, `lenses`, `notes` (a list of strings, never one string) and `orchestration`.
 * Every status must follow from its skeptics (decideFinding), so a dead skeptic can never be counted as a refutation,
 * and the counts must add up.
 */
export const resultErrors = function resultErrors(r, round) {
  const SEV = ['major', 'medium', 'minor'];
  const VERDICTS = ['confirmed', 'refuted', 'unverified'];
  const SHA = /^[0-9a-f]{7,40}$/i;
  const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
  const errors = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['result.json must be a JSON object: { round, range, findings, counts }'];
  if (!Number.isInteger(r.round) || r.round < 1) errors.push('round must be a positive integer (got ' + JSON.stringify(r.round) + ')');
  else if (Number.isInteger(round) && r.round !== round) errors.push('round is ' + r.round + ', but this is round ' + round + ': a result belongs to its own round\'s folder');
  if (!r.range || typeof r.range !== 'object') errors.push('range must be { "from": "<sha>", "to": "<sha>" }');
  else for (const k of ['from', 'to']) if (typeof r.range[k] !== 'string' || !SHA.test(r.range[k])) errors.push('range.' + k + ' must be a commit sha (7-40 hex characters; got ' + JSON.stringify(r.range[k]) + ')');
  if (!Array.isArray(r.findings)) {
    errors.push('findings must be an array (an empty one when nothing was found)');
  } else {
    const seen = new Set();
    r.findings.forEach((f, i) => {
      const where = 'findings[' + i + ']' + (f && typeof f.id === 'string' ? ' (' + f.id + ')' : '');
      if (!f || typeof f !== 'object' || Array.isArray(f)) {
        errors.push(where + ' must be an object');
        return;
      }
      if (typeof f.id !== 'string' || !ID.test(f.id)) errors.push(where + ': id must be a short name like R1-01 (letters, digits, . _ -)');
      else if (seen.has(f.id.toLowerCase())) errors.push('findings[' + i + ']: id "' + f.id + '" is used twice');
      else seen.add(f.id.toLowerCase());
      if (!SEV.includes(f.severity)) errors.push(where + ': severity must be major, medium or minor (got ' + JSON.stringify(f.severity) + ')');
      for (const k of ['file', 'title', 'scenario', 'evidence']) if (typeof f[k] !== 'string' || !f[k].trim()) errors.push(where + ': ' + k + ' must be a non-empty string');
      if (!(f.line === null || f.line === undefined || (Number.isInteger(f.line) && f.line >= 1))) errors.push(where + ': line must be a positive integer or null (got ' + JSON.stringify(f.line) + ')');
      if (f.lens !== undefined && typeof f.lens !== 'string') errors.push(where + ': lens must be a string when given');
      if (!Array.isArray(f.skeptics)) {
        errors.push(where + ': skeptics must be an array of { "verdict", "reason" } (an empty one when none ran)');
        return;
      }
      let shapeOk = true;
      f.skeptics.forEach((s, k) => {
        if (!s || typeof s !== 'object' || !VERDICTS.includes(s.verdict)) {
          errors.push(where + ': skeptics[' + k + '].verdict must be confirmed, refuted or unverified (a skeptic that gave no answer is "unverified")');
          shapeOk = false;
        } else if (typeof s.reason !== 'string') {
          errors.push(where + ': skeptics[' + k + '].reason must be a string');
        }
      });
      if (!['kept', 'refuted', 'unverified'].includes(f.status)) {
        errors.push(where + ': status must be kept, refuted or unverified (got ' + JSON.stringify(f.status) + ')');
      } else if (shapeOk) {
        const expected = decideFinding(f.skeptics);
        if (f.status !== expected) {
          const verdicts = f.skeptics.map((s) => s.verdict).join(', ') || 'none';
          errors.push(where + ': status "' + f.status + '" does not follow from its skeptics (' + verdicts + '): it is "' + expected + '" (kept unless both skeptics refuted it; a skeptic that gave no answer is unverified, never a refutation)');
        }
      }
    });
  }
  if (r.lenses !== undefined && !(Array.isArray(r.lenses) && r.lenses.every((l) => l && typeof l.id === 'string' && ['ok', 'died'].includes(l.status)))) errors.push('lenses, when given, must be [{ "id", "status": "ok"|"died", "findings" }]');
  if (r.notes !== undefined && !(Array.isArray(r.notes) && r.notes.every((n) => typeof n === 'string'))) errors.push('notes, when given, must be an array of strings' + (typeof r.notes === 'string' ? ' (it is one string: write ["' + r.notes.slice(0, 40).replace(/"/g, '\'') + (r.notes.length > 40 ? '…' : '') + '"])' : ''));
  if (r.orchestration !== undefined && r.orchestration !== null) errors.push(...orchestrationProblems(r.orchestration));
  if (!r.counts || typeof r.counts !== 'object') {
    errors.push('counts must be { "findings", "kept", "refuted", "unverified" }');
  } else if (Array.isArray(r.findings)) {
    const want = countFindings(r.findings);
    for (const [k, v] of Object.entries(want)) {
      if (r.counts[k] !== v) errors.push(k === 'findings' ? 'counts.findings is ' + JSON.stringify(r.counts[k]) + ', but there are ' + v + ' finding(s)' : 'counts.' + k + ' is ' + JSON.stringify(r.counts[k]) + ', but ' + v + ' finding(s) are ' + k);
    }
  }
  return errors;
};

/**
 * The result a run would start from (embedded): the round's range and, for a recheck, the earlier result's findings,
 * lenses and notes. `resultErrors` on it before any agent starts catches a shape the run could not record (a recheck
 * of a result whose notes are one string, a range that is no commit) in seconds, not after the whole review.
 * @param config the round's config
 * @param agents agents started so far
 */
export const startingResult = function startingResult(config, agents) {
  const c = config || {};
  const rc = c.recheck || null;
  const findings = rc ? rc.findings : [];
  return {
    round: c.round,
    range: c.range,
    findings,
    counts: countFindings(Array.isArray(findings) ? findings : []),
    lenses: rc ? rc.lenses : [],
    notes: rc ? rc.notes : [],
    orchestration: { mode: 'workflow', agents: Math.max(1, agents || 0), fallbackReason: null },
  };
};
