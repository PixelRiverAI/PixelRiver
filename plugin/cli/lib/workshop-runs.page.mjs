// The Workshop's runs list (workshopRuns): every run of every thing and every request not carried out yet, by day, with
// segments by whose turn it is and a recipe filter, at `#/workshop/runs?recipe=<id>&show=<which>[&view=all]`. By
// default a line per thing (its runs and the requests about it), newest first by what last happened in it, that opens in
// place on its rows; a thing with one row is that row. `view=all` is the flat list of rows, newest first. A row opens its
// run's dock on its thing's page, a request's row the request. Its pure logic (workshopRunsLogic: each row's state, cost
// and chip words, the segments and their counts, the filters, the groups, the order) is a function of its own, so Node
// tests it. Both ship into the page as source text beside ./workshop.page.mjs; workshop-runs.page.d.mts declares their
// types. Every word of a state comes from ./workshop-logic.page.mjs, the thing page's own.

/** The runs list's logic, over the Workshop's logic `L`: plain data in, plain data out. */
export const workshopRunsLogic = function workshopRunsLogic(L) {
  'use strict';
  /** The segments, in order, by whose turn it is: the address's `show`. */
  const SHOWS = ['all', 'yours', 'agent', 'running', 'done'];
  const SHOW_WORDS = { all: 'All', yours: 'Your turn', agent: 'Agent\'s turn', running: 'Running', done: 'Done' };
  /** A `show` as the address gives it: one of SHOWS, else all. */
  const showOf = (v) => (SHOWS.indexOf(v) >= 0 ? v : 'all');
  const two = (n) => String(n).padStart(2, '0');
  /** A time's day on this machine's clock, `YYYY-MM-DD` ('' for none). */
  function dayOf(iso) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const d = new Date(t);
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
  }
  /** A day's heading: "Today", "Yesterday", "2 Dec"; "Earlier" for rows with no time. */
  function dayWords(day, now) {
    if (!day) return 'Earlier';
    const w = L.when(day + 'T00:00', now);
    return w.startsWith('today') ? 'Today' : L.cap(w);
  }
  /** When, beside a row: "today 20:30" today; under another day's heading the time alone ("19:40"). */
  function whenWords(iso, now) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const w = L.when(iso, now);
    if (w.startsWith('today')) return w;
    const d = new Date(t);
    return two(d.getHours()) + ':' + two(d.getMinutes());
  }

  /** Whose turn a run is, by where it stands: the owner's, a worker's at it now, the agent's, or done. */
  function segOfStanding(s) {
    if (!s) return 'done';
    if (s.who === 'owner' && (s.state === 'waiting' || s.state === 'set aside')) return 'yours';
    if (s.state === 'running') return 'running';
    if (s.state === 'waiting' || s.state === 'working' || s.state === 'stuck' || s.state === 'damaged') return 'agent';
    return 'done';
  }
  /**
   * A run's state as its row says it, in the thing page's words (L.standWords): a mark, a tone, at most three words, a
   * detail of a few more (a pick's takes, a failed measure, the stage a worker is at and for how long), the long form, and
   * its segment. An approval that waits on a failed check says so, as the run's dock does.
   */
  function runState(row, now) {
    const s = row.standing;
    const w = row.wait;
    const sw = L.standWords(s);
    const seg = segOfStanding(s);
    let words = sw.words;
    let mark = sw.mark;
    let tone = sw.tone;
    let long = sw.long;
    let detail = '';
    if (s.state === 'waiting' && s.who === 'owner' && s.what === 'pick' && w) detail = (w.mesh ? w.mesh.takes : w.pictures.length) + ' takes';
    else if (s.state === 'waiting' && s.who === 'owner' && s.what === 'approval' && w && w.failed) {
      words = 'Check failed';
      long = 'A check failed: only you can approve it';
      detail = L.failWords(w.failed, false);
    } else if (s.state === 'waiting' && w && w.failed) detail = L.failWords(w.failed, false);
    else if (s.state === 'running' && row.running) {
      const since = Date.parse(row.running.since || '');
      detail = L.stageName(row.running.stage, row.stageTitles) + (Number.isFinite(since) ? ' · ' + L.dur(Math.max(0, (now - since) / 1000)) : '');
      mark = 'live';
      tone = 'info';
    }
    return { seg, mark, tone, words, detail, long: long + (detail ? ' · ' + detail : '') };
  }
  /** A request's state as its row says it: whose turn (the owner's once the agent asked them), its words, its state. */
  function askState(q, listening) {
    const rw = L.requestWords(q.state, listening);
    const who = q.state === 'asked' ? 'owner' : q.state === 'running' ? 'running' : 'agent';
    const ww = L.waitWords({ who, what: 'request' });
    // the agent's turn by the request's own words ("Sent", "Seen", "Waits for agent"): its mark already names the agent
    return { seg: who === 'owner' ? 'yours' : who, mark: ww.mark, tone: ww.tone, words: who === 'agent' ? rw.words : ww.words, detail: '', long: rw.long };
  }
  /** What a row's chip says: "remake", else the first thing a fork changed, else "more takes" or "redo", else its preset (a first run's); null for none. */
  function runChip(row) {
    // a remake of a result the owner set aside, before what it changed
    if (row.again === 'remake') return { label: '', value: 'remake', long: 'Made again: you set its result aside' };
    if (row.changes.length) return L.changeChip(row.changes[0]);
    // made again with the same options: the thing page's words
    if (row.again) return { label: '', value: row.again === 'takes' ? 'more takes' : 'redo', long: row.again === 'takes' ? 'More takes, the same options' : 'A redo, the same options' };
    // the preset by its title ("Drawn"), never a lone name ("default", "gif")
    return row.preset ? { label: '', value: row.presetTitle || row.preset, long: 'The ' + row.preset + ' preset' } : null;
  }
  /** A request's chip: the first option a fork asks to change, else the preset it asks for; null for none. */
  function askChip(q) {
    const set = Object.keys(q.set || {});
    if (set.length) {
      const k = set[0];
      const label = L.optionWords(null, k.split('.').slice(1).join('.'));
      return { label, value: L.valueWords(q.set[k]), long: L.cap(k.split('.')[0]) + ': ' + label + ' ' + q.set[k] };
    }
    return q.preset ? { label: '', value: q.preset, long: 'The ' + q.preset + ' preset' } : null;
  }
  /**
   * A stage's dot: done (or kept from another run), the owner's turn, failed, a worker at it, the agent's turn, skipped,
   * not made yet.
   */
  function dotOf(st, standing) {
    if (st.failed || st.state === 'failed' || st.state === 'unclear') return 'bad';
    if (st.state === 'pick') return standing.who === 'owner' ? 'you' : 'agent';
    if (st.state === 'started' || st.state === 'calling') return standing.state === 'running' ? 'run' : 'agent';
    if (st.state === 'agent') return 'agent';
    if (st.state === 'done' || st.reused) return 'done';
    if (st.state === 'skipped') return 'skip';
    return 'todo';
  }
  const DOT_WORDS = { done: 'made', you: 'your turn', bad: 'failed', run: 'running', agent: 'agent\'s turn', skip: 'skipped', todo: 'not yet' };
  const enc = encodeURIComponent;
  /** The glyph of what a request asks (any other: again, changed). */
  const ASK_ICONS = { reroll: 'refresh', run: 'plus', brief: 'plus', continue: 'right' };
  /**
   * Every row of the list from the answer of `api/workshop-runs`, newest first: a run's (its thing and number, recipe and
   * chip, stage dots, state, cost, when, picture, where it opens) and a request's (its thing or the name asked, what it
   * asks, its state and cost).
   */
  function rowsOf(D, now) {
    const runs = D.runs.runs;
    const out = runs.map((r) => ({
      key: 'run:' + r.run, kind: 'run', at: r.at, day: dayOf(r.at), run: r.run, n: r.n, thing: r.thing,
      name: r.name, line: r.n ? L.runTag(r.n) : '', recipe: r.recipe,
      chip: runChip(r), state: runState(r, now), cost: L.spendWords(r.paid, r.accounts, r.known),
      dots: r.stages.map((st) => {
        const dot = dotOf(st, r.standing);
        return { word: st.word, dot, long: L.stageName(st.word, r.stageTitles) + ': ' + DOT_WORDS[dot] };
      }),
      picture: r.picture, frame: r.frame || null, mesh: r.mesh, makes: r.kind || null, icon: L.kindGlyph(r.kind),
      href: r.thing ? '#/workshop/bench/' + enc(r.thing) + '/run/' + enc(r.run) : '#/workshop',
    }));
    const byN = {};
    for (const a of D.runs.asked) byN[a.n] = a;
    for (const q of D.asked) {
      const a = byN[q.n] || { n: q.n, thing: null, name: null, picture: null, mesh: false, paid: null, known: false };
      const about = q.parentRun ? runs.find((r) => r.run === q.parentRun) : null;
      const rid = q.recipe || (about && about.recipe ? about.recipe.id : null);
      const recipe = rid ? { id: rid, title: q.recipeTitle || (about && about.recipe && about.recipe.id === rid ? about.recipe.title : L.cap(rid)) } : null;
      const price = L.priceLine(q.price, now);
      out.push({
        key: 'ask:' + q.n, kind: 'ask', at: q.sentAt, day: dayOf(q.sentAt), run: null, n: q.n, thing: a.thing || (about ? about.thing : null),
        name: a.name || q.name || (q.inputs && (q.inputs.brief || q.inputs.prompt)) || (recipe ? recipe.title : 'New asset'), line: L.askedWords(q.kind), recipe,
        // its price where it has one (its steps in the tip), else what it makes again of its run, else what may spend
        chip: askChip(q), state: askState(q, D.listening), cost: price ? { paid: price.paid, words: price.paid ? '' : 'free', long: price.long } : L.spendWords(a.paid !== null ? a.paid : true, null, a.paid !== null && a.known),
        dots: [], picture: a.picture, frame: null, mesh: a.mesh, makes: null, icon: ASK_ICONS[q.kind] || 'fork',
        href: '#/workshop/request/' + q.n,
      });
    }
    // newest first; at one time a request before the run it is about
    return out.sort((x, y) => ((x.at || '') !== (y.at || '') ? ((x.at || '') < (y.at || '') ? 1 : -1) : x.kind !== y.kind ? (x.kind === 'ask' ? -1 : 1) : x.key < y.key ? 1 : -1));
  }
  /** How many rows each segment holds. */
  function counts(rows) {
    const n = { all: rows.length, yours: 0, agent: 0, running: 0, done: 0 };
    for (const r of rows) n[r.state.seg] += 1;
    return n;
  }
  /** The recipes of the rows, by title, each with how many rows it has (the filter's choices). */
  function recipesOf(rows) {
    const by = {};
    for (const r of rows) if (r.recipe) (by[r.recipe.id] = by[r.recipe.id] || { id: r.recipe.id, title: r.recipe.title, n: 0 }).n += 1;
    return Object.keys(by).map((k) => by[k]).sort((a, b) => (a.title.toLowerCase() < b.title.toLowerCase() ? -1 : a.title.toLowerCase() > b.title.toLowerCase() ? 1 : 0));
  }
  /** The rows a recipe filter (`recipe`, none for all) and a segment (`show`) keep. */
  function filterRows(rows, f) {
    const show = showOf(f.show);
    return rows.filter((r) => (!f.recipe || (r.recipe && r.recipe.id === f.recipe)) && (show === 'all' || r.state.seg === show));
  }
  /** The segments a group's line looks to, in the order of what most needs a person. */
  const PRESSING = ['yours', 'agent', 'running'];
  const MANY_WORDS = { yours: 'for you', agent: 'with your agent', running: 'running' };
  /**
   * A group's state, for its rows (newest first): the owner's turn first, then the agent's, then a worker's, each in its
   * row's own words when one row is so and as a count when several are ("2 for you"); else what the newest row says.
   */
  function groupState(rows) {
    for (const seg of PRESSING) {
      const xs = rows.filter((r) => r.state.seg === seg);
      if (xs.length === 1) return xs[0].state;
      if (xs.length > 1) {
        const long = xs.map((r) => (r.line ? r.line + ': ' : '') + r.state.words).join(' · ');
        return { seg, mark: xs[0].state.mark, tone: xs[0].state.tone, words: xs.length + ' ' + MANY_WORDS[seg], detail: '', long: xs.length + ' ' + MANY_WORDS[seg] + ' · ' + long };
      }
    }
    return rows[0].state;
  }
  /** The group a row belongs to: its thing's, else (a request for a new thing, a run of none) its own. */
  const groupKey = (r) => (r.thing ? 'thing:' + r.thing : r.key);
  /**
   * The list as groups: a thing with its runs and the requests about it. `rows`: the rows the recipe filter keeps;
   * `shown`: those the segment keeps too, newest first. A group shows when a row of it is shown, and speaks for those
   * rows: its name, recipe, picture (its newest, else the newest of the group's other rows; with none the glyph of what
   * its runs make, else of what a request asks), state, cost and time (its
   * newest's), how many runs and requests, and how many of its rows the segment hides (`other`). Newest first by its
   * newest shown row, so a group moves to the top when something new happens in it.
   */
  function groupsOf(rows, shown) {
    const every = {};
    for (const r of rows) (every[groupKey(r)] = every[groupKey(r)] || []).push(r);
    const by = {};
    const order = [];
    for (const r of shown) {
      const k = groupKey(r);
      if (!by[k]) {
        by[k] = [];
        order.push(k);
      }
      by[k].push(r);
    }
    return order.map((key) => {
      const xs = by[key];
      const all = every[key] || xs;
      const top = xs[0];
      const pic = xs.find((r) => r.picture || r.mesh) || all.find((r) => r.picture || r.mesh) || null;
      const runs = xs.filter((r) => r.kind === 'run').length;
      const recipeRow = xs.find((r) => r.recipe);
      const made = all.find((r) => r.makes);
      return {
        key, thing: top.thing, name: (xs.find((r) => r.kind === 'run') || top).name, recipe: recipeRow ? recipeRow.recipe : null,
        at: top.at, day: top.day, state: groupState(xs), cost: top.cost,
        picture: pic ? pic.picture : null, mesh: pic ? pic.mesh : false, icon: pic ? null : (made || top).icon,
        runs, asks: xs.length - runs, other: Math.max(0, all.length - xs.length), rows: xs, every: all,
      };
    });
  }
  /** The rows (or groups) by day, in their order: each day's key and its rows. */
  function byDay(rows) {
    const out = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.day === r.day) last.rows.push(r);
      else out.push({ day: r.day, rows: [r] });
    }
    return out;
  }
  /** The list's address for a filter: `/workshop/runs`, with `recipe`, `show` and `view` (`all`: the flat list) where they are set. */
  function pathOf(f) {
    const q = new URLSearchParams();
    if (f.recipe) q.set('recipe', f.recipe);
    if (showOf(f.show) !== 'all') q.set('show', showOf(f.show));
    if (f.view === 'all') q.set('view', 'all');
    const s = q.toString();
    return '/workshop/runs' + (s ? '?' + s : '');
  }
  /** What keys a redraw beside the data: the minute, while a row shows a worker's time at a stage (else 0). */
  function tick(D, now) {
    return D.runs.runs.some((r) => r.standing.state === 'running' && r.running && r.running.since) ? Math.floor(now / 60000) : 0;
  }
  return { SHOWS, SHOW_WORDS, showOf, dayOf, dayWords, whenWords, segOfStanding, runState, askState, runChip, askChip, dotOf, rowsOf, counts, recipesOf, filterRows, groupState, groupsOf, byDay, pathOf, tick };
};

/** The runs list, drawn from `api/workshop-runs`'s answer into the page's main column. */
export const workshopRuns = function workshopRuns(X, R) {
  'use strict';
  const { K, L } = X;
  const { h, fill, ic } = K;
  const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
  /** What stands for a row or a group: its picture, a model's mark, else its glyph. */
  const faceEl = (r) => (r.picture || r.mesh ? X.pic(r.picture, 40, { mesh: r.mesh, frame: r.frame }) : h('span', { class: 'ws-rico t-' + (r.state.tone || 'none') }, ic(r.icon, 20)));

  /**
   * One row: a link that opens its run's dock (a request's: the request). In a group (`place` 'group') its line names the
   * thing, so the row leads with what differs (its run, or what it asks) in the name's place, its chip beside it; a
   * thing's one run (`place` 'alone') is the name alone.
   */
  function rowEl(r, now, place) {
    const st = r.state;
    const inGroup = place === 'group';
    const chip = r.chip ? h('span', { class: 'ws-chip is-quiet', title: r.chip.long }, r.chip.label ? h('b', { text: r.chip.label }) : null, (r.chip.label ? ' ' : '') + r.chip.value) : null;
    const when = R.whenWords(r.at, now);
    const long = r.name + (r.line ? ', ' + r.line : '') + ': ' + st.long + (r.recipe ? ' · ' + r.recipe.title : '') + (r.cost.paid ? ' · ' + r.cost.long : '') + (when ? ' · ' + when : '');
    return h('a', { class: 'ws-rrow t-' + (st.seg === 'yours' ? 'warn' : st.seg === 'agent' || st.seg === 'running' ? 'info' : 'none'), href: r.href, 'aria-label': long, 'data-fk': r.key, 'data-seg': st.seg, 'data-recipe': r.recipe ? r.recipe.id : null },
      h('span', { class: 'ws-rpic' }, faceEl(r)),
      inGroup && r.line
        ? h('span', { class: 'ws-rname' }, h('span', { class: 'ws-rlead' }, r.kind === 'ask' ? ic(r.icon, 12) : null, h('b', { class: 'ws-brand', text: r.line }), chip))
        : h('span', { class: 'ws-rname' }, h('b', { class: 'ws-brand' }, K.vis(r.name)), place === 'alone' && r.kind === 'run' ? null : h('span', { class: 'ws-rsub' }, r.kind === 'ask' ? ic(r.icon, 11) : null, r.line)),
      h('span', { class: 'ws-rrecipe' }, r.recipe ? h('span', { class: 'ws-rrtitle', text: r.recipe.title }) : null, inGroup && r.line ? null : chip),
      h('span', { class: 'ws-rdots', title: r.dots.map((d) => d.long).join(' · ') || null }, r.dots.length < 2 ? null : r.dots.map((d) => h('i', { class: 'd-' + d.dot }))),
      h('span', { class: 'ws-rstate t-' + (st.tone || 'none'), title: st.long }, X.mark(st.mark), h('b', { text: st.words }), st.detail ? h('span', { class: 'ws-rdetail', text: st.detail }) : null),
      costEl(r.cost),
      h('span', { class: 'ws-rwhen ws-tnum', text: when }),
      h('span', { class: 'ws-rgo', 'aria-hidden': 'true' }, ic('right', 12)));
  }
  /** What a row can spend: the paid mark alone (and the service it names), its long form the tip and the name; nothing where it spends nothing. */
  const costEl = (c) => (c.paid ? h('span', { class: 'ws-rcost is-paid', role: 'img', 'aria-label': c.long, title: c.long }, X.paidMark(), c.words || null) : h('span', { class: 'ws-rcost' }));

  /** The groups open now (by key), for the page's session: a poll's redraw and a visit to a run and back keep them. */
  const opened = new Set();
  /** The groups whose rows show every segment ("+2 other runs" pressed), until the filter changes. */
  const unfiltered = new Set();
  let unfilteredFor = '';
  const idOf = (key) => 'ws-rg-' + key.replace(/[^A-Za-z0-9_-]/g, '_');

  /** A group's rows as the list draws them: those the segment keeps (every one, once pressed), and the line that shows the others. */
  function kidsOf(g, now, kids) {
    const all = unfiltered.has(g.key);
    const rows = (all ? g.every : g.rows).map((r) => {
      const el = rowEl(r, now, 'group');
      el.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowLeft') return;
        const line = kids.previousElementSibling;
        if (!(line instanceof HTMLElement)) return;
        ev.preventDefault();
        line.focus();
      });
      return el;
    });
    const more = !all && g.other ? h('button', { type: 'button', class: 'ws-rmore', 'data-fk': 'more:' + g.key, title: 'Show every run of ' + g.name, on: { click: () => {
      unfiltered.add(g.key);
      fill(kids, kidsOf(g, now, kids));
      const first = kids.querySelector('.ws-rrow');
      if (first instanceof HTMLElement) first.focus();
    } } }, '+' + plural(g.other, 'other run')) : null;
    return [rows, more];
  }

  /** A group: its line (a button that opens it in place) and, while open, its rows indented under it. */
  function groupEl(g, now) {
    const st = g.state;
    const id = idOf(g.key);
    const isOpen = opened.has(g.key);
    const pending = g.every.filter((r) => r.state.seg === 'yours').length;
    const count = [g.runs && plural(g.runs, 'run'), g.asks && plural(g.asks, 'request'), pending && (pending === 1 || st.seg !== 'yours') && pending + ' for you'].filter(Boolean).join(' · ');
    const when = R.whenWords(g.at, now);
    const long = g.name + ', ' + count + ': ' + st.long + (g.recipe ? ' · ' + g.recipe.title : '') + (g.cost.paid ? ' · ' + g.cost.long : '') + (when ? ' · ' + when : '');
    const kids = h('div', { class: 'ws-rkids', id, role: 'group', 'aria-label': g.name, hidden: !isOpen });
    const line = h('button', { type: 'button', class: 'ws-rrow ws-rline t-' + (st.seg === 'yours' ? 'warn' : st.seg === 'agent' || st.seg === 'running' ? 'info' : 'none'), 'aria-expanded': String(isOpen), 'aria-controls': id, 'aria-label': long, 'data-fk': 'group:' + g.key, 'data-group': g.key, 'data-seg': st.seg, 'data-recipe': g.recipe ? g.recipe.id : null },
      h('span', { class: 'ws-rpic' }, faceEl(g)),
      h('span', { class: 'ws-rname' }, h('b', { class: 'ws-brand' }, K.vis(g.name)), h('span', { class: 'ws-rsub ws-tnum', text: count })),
      h('span', { class: 'ws-rrecipe' }, g.recipe ? h('span', { class: 'ws-rrtitle', text: g.recipe.title }) : null),
      h('span', { class: 'ws-rstate t-' + (st.tone || 'none'), title: st.long }, X.mark(st.mark), h('b', { text: st.words }), st.detail ? h('span', { class: 'ws-rdetail', text: st.detail }) : null),
      costEl(g.cost),
      h('span', { class: 'ws-rwhen ws-tnum', text: when }),
      h('span', { class: 'ws-rgo', 'aria-hidden': 'true' }, ic('down', 12)));
    const wrap = h('div', { class: 'ws-rgrp' + (isOpen ? ' is-open' : ''), 'data-group': g.key }, line, kids);
    /** Open or close the group in place; the rows are made when it opens. */
    const set = (to) => {
      if (to === opened.has(g.key)) return;
      if (to) opened.add(g.key);
      else opened.delete(g.key);
      line.setAttribute('aria-expanded', String(to));
      wrap.classList.toggle('is-open', to);
      kids.hidden = !to;
      if (to) fill(kids, kidsOf(g, now, kids));
      else fill(kids);
    };
    line.addEventListener('click', () => set(!opened.has(g.key)));
    line.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        if (!opened.has(g.key)) return set(true);
        const first = kids.querySelector('.ws-rrow,.ws-rmore');
        if (first instanceof HTMLElement) first.focus();
      } else if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        set(false);
      }
    });
    if (isOpen) fill(kids, kidsOf(g, now, kids));
    return wrap;
  }

  /** Runs are grouped by asset or listed individually, with a shared status filter. */
  function draw(box, D, lib, params) {
    const now = X.now();
    const f = { recipe: null, show: R.showOf(params.show), view: params.view === 'all' ? 'all' : null };
    const all = R.rowsOf(D, now);
    const n = R.counts(all);
    const shown = R.filterRows(all, f);
    const go = (to) => X.go(R.pathOf({ ...f, ...to }));
    const counted = lib ? plural(lib.counts.things, 'asset') + ' · ' + plural(lib.counts.runs, 'run') : plural(D.runs.runs.length, 'run');
    const segs = h('div', { class: 'ws-seg ws-rsegs', role: 'group', 'aria-label': 'Show' }, R.SHOWS.map((id) => h('button', { type: 'button', 'aria-pressed': String(f.show === id), 'data-filter': 'runs-' + id, 'aria-label': R.SHOW_WORDS[id] + ', ' + n[id], on: { click: () => go({ show: id }) } }, R.SHOW_WORDS[id], h('span', { class: 'ws-count', 'aria-hidden': 'true', text: String(n[id]) }))));
    const view = h('div', { class: 'ws-seg ws-rview', role: 'group', 'aria-label': 'View' },
      [[null, 'Groups', 'groups'], ['all', 'All runs', 'all']].map(([v, words, id]) => h('button', { type: 'button', 'aria-pressed': String(f.view === v), 'data-filter': 'runs-view-' + id, on: { click: () => go({ view: v }) } }, words)));
    const head = h('header', { class: 'ws-head ws-runshead' },
      h('h1', null, h('span', { class: 'ws-brand', text: 'Runs' }), h('span', { class: 'ws-plain ws-tnum', text: counted })),
      all.length ? h('div', { class: 'ws-rtools' }, view, segs) : null);
    if (!all.length) return fill(box, h('div', { class: 'ws-runs' }, head, h('div', { class: 'ws-empty' }, h('span', { text: 'No runs yet.' }), h('a', { class: 'btn btn-sm', href: '#/workshop/bench/new' }, 'Agent Chat', ic('right', 12)))));
    // "+2 other runs" holds for the filter it was pressed under
    const filterKey = f.recipe + '|' + f.show;
    if (filterKey !== unfilteredFor) {
      unfilteredFor = filterKey;
      unfiltered.clear();
    }
    const days = f.view === 'all'
      ? R.byDay(shown).map((g) => h('section', { class: 'ws-rday', 'data-day': g.day || 'none' },
        h('h2', { class: 'ws-eyebrow' }, R.dayWords(g.day, now), h('span', { class: 'ws-tnum', text: ' · ' + g.rows.length })),
        h('div', { class: 'ws-rrows' }, g.rows.map((r) => rowEl(r, now)))))
      : R.byDay(R.groupsOf(all, shown)).map((d) => h('section', { class: 'ws-rday', 'data-day': d.day || 'none' },
        h('h2', { class: 'ws-eyebrow' }, R.dayWords(d.day, now), h('span', { class: 'ws-tnum', text: ' · ' + d.rows.length })),
        h('div', { class: 'ws-rrows is-groups' }, d.rows.map((g) => (g.every.length === 1 ? rowEl(g.every[0], now, 'alone') : groupEl(g, now))))));
    fill(box, h('div', { class: 'ws-runs' }, head, days.length ? days : h('p', { class: 'ws-plain', text: 'None' })));
  }
  return { draw };
};
