export const meta = {
  "name": "review",
  "description": "PixelRiver correctness review of a packet from pixelriver review packet (args: {\"packet\": \"<the absolute path of .pixelriver/review/rN>\", \"round\": N}; \"game\": \"<the game's absolute folder>\" when the session runs elsewhere): 1 packet reader, 3 read-only finder lenses, skeptics with several findings per agent (skeptic 2 only where skeptic 1 did not confirm; kept unless both refute it), 1 recorder: at most 9 agents unless the packet allows more (never more than 30); writes result.json",
  "whenToUse": "After pixelriver review packet, as an alternative to starting its review-workflow.js with scriptPath; read-only except result.json and each agent's notes file",
  "phases": [
    {
      "title": "Load",
      "detail": "one agent reads the round's workflow-input.json (recheck-input.json for a recheck) in the game's folder and reports that folder; its copy must match the digest"
    },
    {
      "title": "Find",
      "detail": "3 read-only finder lenses over the diff"
    },
    {
      "title": "Verify",
      "detail": "skeptics try to refute each finding, several findings per agent; skeptic 2 only where skeptic 1 did not confirm"
    },
    {
      "title": "Record",
      "detail": "write .pixelriver/review/rN/result.json"
    }
  ]
}
// The PixelRiver correctness review as a plugin workflow (pixelriver:review). Made from plugin/cli/lib/review-workflow.mts by
// pluginWorkflowScript(): do not edit it by hand. Every agent is read-only, except the recorder, which writes
// result.json only, and each agent's own notes file. A Workflow script cannot read files, so the first agent reads
// the round's input (written by pixelriver review packet) and the copy must match the digest in it.

function decideFinding(skeptics) {
  const verdicts = (Array.isArray(skeptics) ? skeptics : []).map((s) => (s && (s.verdict === 'confirmed' || s.verdict === 'refuted') ? s.verdict : 'unverified'));
  if (verdicts.includes('confirmed')) return 'kept';
  if (verdicts.filter((v) => v === 'refuted').length >= 2) return 'refuted';
  return 'unverified';
}

function titleOverlap(a, b) {
  const STOP = new Set(['the', 'and', 'for', 'not', 'with', 'when', 'that', 'this', 'from', 'are', 'was', 'can', 'but', 'its', 'into', 'after', 'before', 'then', 'than', 'has', 'have', 'does', 'one']);
  const words = (s) => new Set((String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w)));
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n += 1;
  return n / Math.min(A.size, B.size);
}

function dedupeFindings(candidates, existing) {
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
}

function similarPairs(findings) {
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
}

function normalizeFinding(f, lens) {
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
}

function assignIds(findings, round, existing) {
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
}

function countFindings(findings) {
  const out = { findings: 0, kept: 0, refuted: 0, unverified: 0 };
  for (const f of findings || []) {
    out.findings += 1;
    if (f && f.status === 'kept') out.kept += 1;
    else if (f && f.status === 'refuted') out.refuted += 1;
    else out.unverified += 1;
  }
  return out;
}

function planBatches(items, slots) {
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
}

function skepticBox(count, perFinding, whole) {
  return Math.max(1, Math.min(whole, perFinding * count));
}

function digestOf(value) {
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
}

function readArgs(args) {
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
}

function slashPath(p) {
  const t = String(p == null ? '' : p).trim().replace(/\\/g, '/');
  const s = t.replace(/\/+$/, '');
  if (!s) return t ? '/' : '';
  return /^[A-Za-z]:$/.test(s) ? s + '/' : s;
}

function isAbsolutePath(p) {
  return typeof p === 'string' && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(p.trim());
}

function samePath(a, b) {
  const x = slashPath(a).toLowerCase();
  return Boolean(x) && x === slashPath(b).toLowerCase();
}

function reviewRootOf(p) {
  if (!isAbsolutePath(p)) return null;
  const m = /^(.*?)\/\.pixelriver\/review\/r\d{1,2}(?:\/[^/]+\.json)?$/i.exec(slashPath(p));
  return m ? slashPath(m[1] || '/') : null;
}

function gameLine(root) {
  return 'The game is at ' + root + ': cd there first; never search for another .pixelriver folder (one anywhere else is another game).';
}

function quoted(s) {
  const special = ['$', String.fromCharCode(96), '"', String.fromCharCode(92)].some((c) => s.includes(c));
  return special && !s.includes("'") ? "'" + s + "'" : '"' + s + '"';
}

function checkInput(input, want) {
  const w = want || {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'the packet input is not a JSON object';
  const { digest, ...rest } = input;
  if (typeof digest !== 'string' || digestOf(rest) !== digest) return 'the packet reader\'s copy of the input does not match its digest, so nothing ran';
  if (input.schema !== 1) return 'the packet input has schema ' + JSON.stringify(input.schema) + ', and this workflow reads schema 1 (make the packet again with this PixelRiver version)';
  const kind = w.recheck ? 'recheck' : 'review';
  if (input.kind !== kind) return 'the packet input is a ' + input.kind + ' input, and a ' + kind + ' was asked for';
  if (w.round && input.round !== w.round) return 'the packet input is for round ' + input.round + ', and round ' + w.round + ' was asked for';
  return null;
}

function boundCaps(config, caps) {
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
}

function orchestrationProblems(o) {
  const MODES = ['workflow', 'subagents', 'single'];
  if (!o || typeof o !== 'object' || Array.isArray(o)) return ['orchestration, when given, must be { "mode", "agents", "fallbackReason" }'];
  const errors = [];
  if (!MODES.includes(o.mode)) errors.push('orchestration.mode must be ' + MODES.join(', ') + ' (got ' + JSON.stringify(o.mode) + ')');
  if (!Number.isInteger(o.agents) || o.agents < 1 || o.agents > 1000) errors.push('orchestration.agents must be how many agents ran, a positive integer (got ' + JSON.stringify(o.agents) + ')');
  else if (o.mode === 'single' && o.agents !== 1) errors.push('orchestration.agents is ' + o.agents + ', but a single-agent review is 1 agent');
  if (!(o.fallbackReason === null || o.fallbackReason === undefined || typeof o.fallbackReason === 'string')) errors.push('orchestration.fallbackReason must be a string or null');
  else if (o.mode !== 'workflow' && MODES.includes(o.mode) && !String(o.fallbackReason == null ? '' : o.fallbackReason).trim()) errors.push('orchestration.fallbackReason must say why the review ran as ' + (o.mode === 'single' ? 'a single agent' : 'subagents') + ' and not a workflow (e.g. "workflows not opted in")');
  return errors;
}

function resultErrors(r, round) {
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
}

function startingResult(config, agents) {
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
}

const CAPS = {"lenses":3,"skeptics":2,"maxPerLens":10,"minAgents":7,"maxAgents":30,"defaultAgents":9};
const ORCH = { preAgents: 1, root: null };
const A = readArgs(args);
const INPUT_NAME = A.recheck ? 'recheck-input.json' : 'workflow-input.json';
const LOAD_SCHEMA = {
  type: 'object',
  properties: { found: { type: 'boolean' }, root: { type: 'string' }, packet: { type: 'string' }, file: { type: 'string' }, input: { type: 'object' }, hasResult: { type: 'boolean' }, problem: { type: 'string' } },
  required: ['found', 'root', 'packet'],
};
// the game's folder: an absolute "game" or packet from args, kept as given (forward slashes); else the reader finds it
// from the session's folder, and a relative packet is resolved inside it, never in the session's folder
const askedAbsPacket = isAbsolutePath(A.packet) ? slashPath(A.packet) : null;
const knownRoot = (isAbsolutePath(A.game) ? slashPath(A.game) : null) || reviewRootOf(askedAbsPacket) || null;
const inGame = (r, rel) => (r.endsWith('/') ? r : r + '/') + slashPath(rel).replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
const underRoot = (r, p) => {
  const a = slashPath(r).toLowerCase().replace(/\/$/, '');
  const b = slashPath(p).toLowerCase();
  return b === a || b.startsWith(a + '/');
};
const folder = askedAbsPacket
  ? 'the folder ' + askedAbsPacket + ' (when that names a file, the folder it is in)'
  : A.packet
    ? 'the folder ' + (knownRoot ? inGame(knownRoot, A.packet) : A.packet + ' inside the game\'s folder') + ' (when that names a file, the folder it is in)'
    : A.round
      ? 'the folder ' + (knownRoot ? inGame(knownRoot, '.pixelriver/review/r' + A.round) : '.pixelriver/review/r' + A.round + ' of the game\'s folder')
      : 'the newest folder .pixelriver/review/r<N> (highest N) of the game\'s folder' + (knownRoot ? ' (' + knownRoot + ')' : '') + ' that has ' + INPUT_NAME + (A.recheck ? '' : ' and no result.json');
const findRoot = (from) => 'root: the game\'s folder, the one that holds pixelriver/project.json: run pixelriver project show --json' + (from ? ' --cwd ' + quoted(from) : '') + ' once and report its "root" (an absolute path, forward slashes). Never search other folders for a PixelRiver project or another .pixelriver folder: with no project there, root is "" and problem says "no PixelRiver project in ' + (from || 'the current folder') + '".';
phase('Load');
const loaded = await agent([
  'Read one file and answer with what is in it. READ-ONLY: never edit, create, move or delete a file, and run nothing but file reads, folder listings' + (knownRoot ? '' : ' and the one pixelriver command below') + '.',
  knownRoot ? gameLine(knownRoot) : '',
  knownRoot ? 'root: ' + knownRoot + ' (given).' : findRoot(askedAbsPacket || A.game) + ' Then cd to it.',
  'The file: ' + INPUT_NAME + ' in ' + folder + '. Look only inside the game\'s folder.',
  'Answer found: true, root: the game\'s folder, packet: the folder that holds the file, file: its path (root, packet and file as absolute paths with forward slashes), and input: the JSON object in it exactly as written: every key and value, each string character for character (no reformatting, nothing added or left out). The workflow checks your copy against the digest inside it.',
  'Also answer hasResult: true when that folder has a file named result.json, else false.',
  'When there is no such file, answer found: false, root and packet as far as you know them ("" otherwise), and problem: where you looked.',
].filter(Boolean).join('\n'), { label: 'read the packet', phase: 'Load', schema: LOAD_SCHEMA, effort: 'low' });
const root = knownRoot || (loaded && isAbsolutePath(loaded.root) ? slashPath(loaded.root) : null);
const ARGS_HINT = '{"packet": "<the absolute path of its .pixelriver/review/rN folder>", "round": N' + (A.recheck ? ', "recheck": true' : '') + '}';
let problem = !loaded || !loaded.found || !loaded.input ? 'no ' + INPUT_NAME + ' was read from ' + folder + (loaded && loaded.problem ? ' (' + loaded.problem + ')' : '') : checkInput(loaded.input, A);
let next = 'make the packet with pixelriver review packet' + (A.recheck ? ' --round <n> --recheck' : '') + ', then start the script it wrote with scriptPath, or this workflow with args ' + ARGS_HINT;
// no agent runs without the game's absolute folder: one started in the session's folder would review another game
if (!problem && !root) {
  problem = 'the reader found no game folder' + (loaded.problem ? ' (' + loaded.problem + ')' : '') + ' and no absolute packet or game folder was given';
  next = 'start this workflow with args ' + ARGS_HINT + ' (or add "game": "<the game\'s absolute folder>")';
}
// the input names the game it was made in (its prompt files, notes and result.json are there): it must be this one
if (!problem && !samePath(loaded.input.root, root)) {
  problem = 'the packet input was made in the game at ' + slashPath(loaded.input.root) + ', not in ' + root + ' (the game this run reviews)';
  next = 'in the game at ' + root + ', make the packet with pixelriver review packet' + (A.recheck ? ' --round <n> --recheck' : '') + ', then start this workflow with args ' + ARGS_HINT;
}
// a full review of a round that has its result would overwrite the verdicts: only a recheck rewrites result.json
if (!problem && !A.recheck && loaded.hasResult === true) {
  const R = loaded.input.round;
  problem = 'round ' + R + ' already has result.json, and a full review would overwrite its verdicts';
  next = 'log it with pixelriver review log --round ' + R + '; to re-run only what gave no answer: pixelriver review packet --round ' + R + ' --recheck, then its recheck-workflow.js with scriptPath, or this workflow with args {"packet": "<the absolute path of the round folder>", "round": ' + R + ', "recheck": true}';
}
if (problem) {
  log(problem + ': nothing ran; ' + next);
  return { ran: false, problem, root };
}
ORCH.root = root;
// the round folder: an absolute packet from args as given; else the reader's when it is inside the game; else the
// relative packet, or the input's round, inside the game
const PACKET = askedAbsPacket || (isAbsolutePath(loaded.packet) && underRoot(root, loaded.packet) ? slashPath(loaded.packet) : null) || inGame(root, A.packet || '.pixelriver/review/r' + loaded.input.round);
log('round ' + loaded.input.round + ' of the game at ' + root + ' (packet ' + PACKET + ')');
const CONFIG = loaded.input;

// the caps live in code: whatever the config says, a round runs 3 lenses, 2 skeptic angles and at most CAPS.maxAgents agents
const CAPPED = boundCaps(CONFIG, CAPS);
if (CAPPED.problem) {
  log(CAPPED.problem + ': nothing ran; make the packet again with pixelriver review packet (never edit its files or scripts)');
  return { ran: false, problem: CAPPED.problem };
}
const C = CAPPED.config;
// the result's shape is checked before any reviewer starts: one this run could not record (a recheck of a result whose
// notes are one string, a range that is no commit) stops it now, not at pixelriver review log after the whole review
const SHAPE = resultErrors(startingResult(C, ORCH.preAgents), C.round);
if (SHAPE.length) {
  const why = 'the result this review would write does not have the result shape (' + SHAPE.slice(0, 3).join('; ') + (SHAPE.length > 3 ? '; ' + (SHAPE.length - 3) + ' more' : '') + ')';
  log(why + ': nothing ran; make the packet again with pixelriver review packet' + (C.recheck ? ' --round ' + C.round + ' --recheck after fixing result.json (pixelriver review log --round ' + C.round + ' --check lists what is wrong)' : ''));
  return { ran: false, problem: why };
}
const RANK = { major: 0, medium: 1, minor: 2 };
const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['major', 'medium', 'minor'] },
          file: { type: 'string' },
          line: { type: 'integer' },
          title: { type: 'string' },
          scenario: { type: 'string' },
          evidence: { type: 'string' },
        },
        required: ['severity', 'file', 'line', 'title', 'scenario', 'evidence'],
      },
    },
  },
  required: ['findings'],
};
const VERDICTS_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['confirmed', 'refuted'] }, reason: { type: 'string' } },
        required: ['id', 'verdict', 'reason'],
      },
    },
  },
  required: ['verdicts'],
};
const RECORD_SCHEMA = {
  type: 'object',
  properties: { written: { type: 'boolean' }, path: { type: 'string' }, problem: { type: 'string' } },
  required: ['written', 'path'],
};
const clipReason = (s) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > 600 ? t.slice(0, 597) + '...' : t;
};
// every agent goes through start(), so the count the result records is the count that ran. Each role asks for its
// plugin agent type (pixelriver:review-lens, pixelriver:skeptic, pixelriver:recorder). A host without that type ("agent type '<t>' not
// found") runs the default agent in the same slot, and every later call does too; a type the user's permission rules
// deny is never swapped for an agent with more tools: nothing runs (its lens or check gives no answer, so nothing is
// dropped: an unanswered check leaves a finding unverified, kept) and later calls for that type start nothing. Any other
// failure (a spent budget, a host error) is noted with its reason and gives no answer, so the run still returns its result.
let started = ORCH.preAgents;
let fallbackReason = null;
const denied = {};
const failed = {};
const start = async (prompt, opts) => {
  if (opts.agentType && denied[opts.agentType]) return null;
  started += 1;
  const o = Object.assign({}, opts);
  if (fallbackReason) delete o.agentType;
  const fail = (err) => {
    failed[opts.label] = clipReason(err && err.message ? err.message : err).slice(0, 200);
    note('"' + opts.label + '" failed: ' + failed[opts.label]);
    return null;
  };
  try {
    return await agent(prompt, o);
  } catch (e) {
    const raw = String(e && e.message ? e.message : e);
    if (o.agentType && /denied by permission rule|denied by the current permission settings/i.test(raw)) {
      started -= 1;
      if (!denied[o.agentType]) note('plugin agent ' + o.agentType + ' is denied by your permission settings (' + clipReason(raw).slice(0, 200) + '): not run; allow Agent(' + o.agentType + '), then pixelriver review packet --round ' + C.round + ' --recheck runs what gave no answer');
      denied[o.agentType] = true;
      return null;
    }
    if (o.agentType && /agent type '[^']+' not found|unknown agent type|no agent named/i.test(raw)) {
      if (!fallbackReason) note('plugin agent type ' + o.agentType + ' not found here: the default agent runs instead');
      fallbackReason = 'plugin agent type ' + o.agentType + ' not found: the default agent ran instead';
      delete o.agentType;
      try {
        return await agent(prompt, o);
      } catch (e2) {
        return fail(e2);
      }
    }
    return fail(e);
  }
};
// every lens, skeptic and recorder is told the game's absolute folder first: workflow agents start in the session's
// folder (the plugin workflow's checked root, else the round's own config.root)
const GAME_ROOT = slashPath(ORCH.root || C.root);
const GAME_LINE = isAbsolutePath(GAME_ROOT) ? gameLine(GAME_ROOT) + '\n\n' : '';
// an inline prompt (the per-round script), or the prompt file the CLI wrote (the plugin workflow)
const promptOf = (x, tail) => GAME_LINE + (typeof x.prompt === 'string' ? x.prompt : 'Your instructions are in the file ' + x.promptFile + ': read the whole file first, then follow it exactly.' + (tail ? ' ' + tail : ''));
const decisive = (s) => Boolean(s && (s.verdict === 'confirmed' || s.verdict === 'refuted'));

const previous = C.recheck ? C.recheck.findings.map((f) => ({ ...f, skeptics: (f.skeptics || []).slice() })) : [];
const lensesToRun = C.recheck ? C.lenses.filter((l) => C.recheck.lensesToRun.includes(l.id)) : C.lenses;
const lensReport = C.recheck ? (C.recheck.lenses || []).filter((l) => !C.recheck.lensesToRun.includes(l.id)) : [];
// a recheck keeps the earlier notes (a list: SHAPE checked it), except those about what it runs again: the lenses it
// re-runs (their own notes and their failed "find: <title>" call) and every failed skeptic or recorder call
const staleNote = (n) => {
  const s = String(n);
  if (lensesToRun.some((l) => s.includes('"' + l.title + '"') || s.indexOf('"find: ' + l.title + '" failed: ') === 0)) return true;
  return s.indexOf('"record result.json" failed: ') === 0 || (s.indexOf('"skeptic ') === 0 && s.includes('" failed: '));
};
const notes = C.recheck ? (Array.isArray(C.recheck.notes) ? C.recheck.notes : []).filter((n) => !staleNote(n)) : [];
const note = (text) => {
  notes.push(text);
  log(text);
};
CAPPED.clamped.forEach(note);
const K = C.skeptics.length;
// the agent cap: the finders and the recorder are fixed; the skeptics share what is left, at least one per angle
const skepticRoom = Math.max(K, C.maxAgents - started - lensesToRun.length - 1);

phase('Find');
if (lensesToRun.length) log('Round ' + C.round + ': ' + lensesToRun.length + ' read-only finder lens(es) over ' + C.range.from.slice(0, 7) + '..' + C.range.to.slice(0, 7) + '; at most ' + (started + lensesToRun.length + skepticRoom + 1) + ' agents in all');
const answers = await parallel(lensesToRun.map((l) => () => start(promptOf(l, C.readOnly), { label: 'find: ' + l.title, phase: 'Find', schema: FINDINGS_SCHEMA, agentType: 'pixelriver:review-lens' })));
const candidates = [];
answers.forEach((answer, i) => {
  const l = lensesToRun[i];
  if (!answer || !Array.isArray(answer.findings)) {
    lensReport.push({ id: l.id, status: 'died', findings: 0 });
    note('finder lens "' + l.title + '" returned nothing (died or halted): its part of the checklist is not covered; pixelriver review packet --round ' + C.round + ' --recheck runs it again');
    return;
  }
  // normalizeFinding fills what a finder left empty, so only a finding with nothing to say is dropped (and said)
  const raw = answer.findings.map((f) => normalizeFinding(f, l.id));
  const blank = raw.filter((f) => !f.title);
  if (blank.length) note('finder lens "' + l.title + '": ' + blank.length + ' finding(s) with no title and no scenario: dropped (' + blank.map((f) => f.file + (f.line ? ':' + f.line : '')).join(', ') + ')');
  const list = raw.filter((f) => f.title).sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  if (list.length > C.maxPerLens) note('finder lens "' + l.title + '": kept the ' + C.maxPerLens + ' most severe of ' + list.length + ' findings (' + (list.length - C.maxPerLens) + ' dropped)');
  const taken = list.slice(0, C.maxPerLens);
  lensReport.push({ id: l.id, status: 'ok', findings: taken.length });
  candidates.push(...taken);
});
const merged = dedupeFindings(candidates, previous);
if (merged.duplicates) log(merged.duplicates + ' duplicate finding(s) merged');
const fresh = assignIds(merged.unique, C.round, previous).map((f) => ({ ...f, skeptics: [] }));
const all = [...previous, ...fresh];
for (const [a, b] of similarPairs(all)) {
  if (fresh.some((f) => f.id === a || f.id === b)) note(a + ' and ' + b + ' are in the same file with similar titles: check whether they are one bug before fixing both (nothing was merged)');
}

phase('Verify');
// Skeptic k runs only for findings still undecided, in the slots with no verdict yet (a recheck re-runs the dead ones).
// A confirmation keeps a finding whatever a later skeptic says, so skipping the later skeptic changes no decision.
// Several findings share one skeptic agent, so the round fits the agent cap and every finding is still checked.
const shown = (f) => ({ id: f.id, severity: f.severity, file: f.file, line: f.line, title: f.title, scenario: f.scenario, evidence: f.evidence });
const batchBox = (n) => skepticBox(n, C.skepticMinutes, C.minutes);
const idsText = (batch) => (batch.length <= 4 ? batch.map((f) => f.id).join(' ') : batch.slice(0, 3).map((f) => f.id).join(' ') + ' +' + (batch.length - 3));
let skepticAgents = 0;
for (let k = 0; k < K; k += 1) {
  const todo = all.filter((f) => decideFinding(f.skeptics) === 'unverified' && !decisive(f.skeptics[k]));
  if (!todo.length) continue;
  const room = Math.max(1, skepticRoom - skepticAgents - (K - k - 1));
  const batches = planBatches(todo, room);
  log('skeptic ' + (k + 1) + ' (' + C.skeptics[k].id + '): ' + todo.length + ' finding(s) in ' + batches.length + ' agent(s); each tries to refute them');
  const replies = await parallel(batches.map((batch, b) => () => start(
    promptOf(C.skeptics[k], C.readOnly) +
      '\n\nYour notes file (partial results): ' + C.notesDir + '/skeptic-' + (k + 1) + '-' + (b + 1) + '.md: append each verdict there as you reach it.' +
      '\nTime box: about ' + batchBox(batch.length) + ' minute(s) for these ' + batch.length + ' finding(s); answer with what you have when it ends.' +
      '\n\nThe finding(s) to check, each on its own: answer one verdict per id; leave out an id you did not check (it stays unverified, never a refutation):\n' + JSON.stringify(batch.map(shown), null, 2),
    { label: 'skeptic ' + (k + 1) + ': ' + idsText(batch), phase: 'Verify', schema: VERDICTS_SCHEMA, agentType: 'pixelriver:skeptic' },
  )));
  skepticAgents += batches.length;
  batches.forEach((batch, b) => {
    const got = new Map();
    for (const v of replies[b] && Array.isArray(replies[b].verdicts) ? replies[b].verdicts : []) {
      const id = String((v && v.id) || '').trim().toLowerCase();
      if (id && !got.has(id) && decisive(v)) got.set(id, v);
    }
    for (const f of batch) {
      const v = got.get(String(f.id).toLowerCase());
      f.skeptics[k] = v ? { verdict: v.verdict, reason: clipReason(v.reason) } : { verdict: 'unverified', reason: C.noAnswer };
    }
  });
}
for (const f of all) {
  const decided = decideFinding(f.skeptics) !== 'unverified';
  for (let k = 0; k < K; k += 1) if (!f.skeptics[k]) f.skeptics[k] = { verdict: 'unverified', reason: decided ? C.notNeeded : C.noAnswer };
  f.status = decideFinding(f.skeptics);
}
const order = C.lenses.map((l) => l.id);
const before = C.recheck && C.recheck.orchestration && Number.isInteger(C.recheck.orchestration.agents) ? C.recheck.orchestration.agents : 0;
const result = {
  round: C.round,
  range: { from: C.range.from, to: C.range.to },
  findings: all.map((f) => Object.assign({ id: f.id, severity: f.severity, file: f.file, line: f.line, title: f.title, scenario: f.scenario, evidence: f.evidence, status: f.status, skeptics: f.skeptics }, f.lens ? { lens: f.lens } : {})),
  counts: countFindings(all),
  lenses: lensReport.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
  notes,
  // the recorder below is the last agent
  orchestration: { mode: 'workflow', agents: before + started + 1, fallbackReason },
};
if (result.counts.unverified) log(result.counts.unverified + ' finding(s) unverified (a skeptic gave no answer): treat them as kept, or run pixelriver review packet --round ' + C.round + ' --recheck');

phase('Record');
// checked again before the recorder writes it: a result pixelriver review log would refuse is returned, never written
const BAD = resultErrors(result, C.round);
if (BAD.length) {
  log('the review result does not have the result shape (' + BAD.slice(0, 3).join('; ') + '): result.json was not written; save the JSON this workflow returns after fixing it, then pixelriver review log --round ' + C.round);
  return Object.assign({}, result, { problem: 'result shape: ' + BAD.join('; ') });
}
// effort 'low' on the call too: the default agent that stands in for a missing pixelriver:recorder type runs at low as well
// a recorder call that fails (a spent budget, a host error) loses nothing: the result is returned for the root to save
const recorded = await start(promptOf(C.recorder) + '\n\n<<<RESULT_JSON\n' + JSON.stringify(result, null, 2) + '\nRESULT_JSON>>>', { label: 'record result.json', phase: 'Record', schema: RECORD_SCHEMA, effort: 'low', agentType: 'pixelriver:recorder' });
const recordError = failed['record result.json'] || null;
// the count above includes the recorder; a denied recorder never started
result.orchestration.agents = before + started;
if (!recorded || !recorded.written) log('result.json was not written' + (recordError ? ' (the recorder failed: ' + recordError + ')' : recorded && recorded.problem ? ' (' + clipReason(recorded.problem).slice(0, 200) + ')' : '') + ': save the JSON this workflow returns to ' + C.resultPath + ' yourself (or pass its output file to pixelriver review log --round ' + C.round + ' --from <file>), then run pixelriver review log --round ' + C.round);
else log(result.counts.kept + ' kept, ' + result.counts.refuted + ' refuted, ' + result.counts.unverified + ' unverified (' + result.orchestration.agents + ' agents); next: pixelriver review log --round ' + C.round);
return result;
