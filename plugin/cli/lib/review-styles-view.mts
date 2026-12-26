// The Style Browser's part of the review page (./review-page.mts), for the kind ./review-styles.mts registers: browser
// code, sent as source text, and its styles. Like the pick, it puts its own stage and action row in the review's shell,
// under the shell's top bar (the game's name and Home), and hides the shell's strip, tools row and panel:
// The filter panel and style detail open as dialogs. The picks counter also walks through filtered-out picks.
// Pictures and paired UI examples come from this page's own origin. Draft picks and filters stay in localStorage.
//
// The view's text is shipped, so its types stay outside it (Node blanks annotations with spaces): `stylesView` is
// typed by `Kind`, the object it returns, and the view's state and helpers are that object's members, typed there.
import { NIGHT } from './note-kit.mts';
import type { styleUiButton } from './game-brief.page.mjs';
import type { PageExample, PageStyle, StylesPageData } from './review-styles.mts';

import type { ReviewShellParts } from './review-page.page.mjs';
import type { KitToast as Toast } from './review-kit.page.mjs';

type Data = StylesPageData & { kind: string; id: string; version: string };
type Parts = ReviewShellParts<Data>;
type Service = 'image' | 'models3d' | 'blender';
type Version = 'imagegen' | 'agent';
type Made = 'code' | 'image' | 'models';
type Filters = { now: boolean; made: string[]; family: string[]; genre: string[]; core: boolean };
/** A style's one control now: Picked, Pick, Set up X, or Asked your agent (`short`: its words on a card). */
type Control = { kind: 'picked' | 'pick' | 'setup' | 'asked'; label: string; short: string; icon: string; service: Service | null };
/** A card's parts that change: the card, its order badge, its picture box and its control. */
type Card = { el: HTMLElement; order: HTMLElement; pic: HTMLElement; btn: HTMLButtonElement };
/** For checks, tests and the UI gallery: the view as it is drawn, and its controls without the pointer. */
type Hooks = {
  cards: () => string[]; picks: () => string[]; pick: (id: string) => void; filters: () => Filters; setFilters: (o: Partial<Filters>) => void;
  openFilter: () => void; detail: (id: string) => void; version: (id: string, v: Version) => void; send: () => Promise<void>;
};
/** What the shell asks of a kind (see ./review-pick-view.mts). */
type ShellView = {
  mark: () => null; first: () => null; pills: () => [string, string][]; main: () => null; act: () => void; panel: () => null;
  key: (k: string) => boolean; keys: [string[], string][]; apply: (prev: Data, next: Data) => void; hooks: () => Hooks;
};
/** The view: what the shell asks of it, then its own constants, state and parts. */
type Kind = ShellView & {
  SERVICES: Service[]; VERSIONS: Version[]; CHIP: Record<Service, [string, string]>; SETUP_WORD: Record<Service, string>;
  MADE: [Made, string, string][]; FAMILY_ICON: Record<string, string>; VERSION_ICON: Record<Version, [string, string]>;
  GENRES_FIRST: number; FILTER_KEY: string;
  D: Data; BY: Map<string, PageStyle>; picks: string[]; seen: string; F: Filters; shown: Map<string, Version>; askedHere: Set<Service>;
  busy: Service | null; wasFrozen: boolean; wasSending: boolean; shownId: string; moreGenres: boolean; builtKey: string;
  cards: Map<string, Card>; secs: { el: HTMLElement; small: HTMLElement; ids: string[] }[]; dtBtn: HTMLButtonElement | null;
  swipe: { id: number; x: number; y: number; t: number } | null;
  start(): void; blank(): Filters; loadFilters(): Filters; strings(v: unknown): string[]; countIn(group: string, test: (s: PageStyle) => boolean): number;
  segBtn(label: string, on: boolean, fk: string, core: boolean): HTMLButtonElement; navBtn(icon: string, label: string, d: number, on: boolean): HTMLButtonElement; draftKey(): string; known(list: unknown): string[]; ownPicks(saved: unknown): unknown;
  ready(s: Service): boolean; asked(s: Service): boolean; madeOf(s: PageStyle): Made; missing(s: PageStyle): Service[]; canNow(s: PageStyle): boolean;
  versions(s: PageStyle): Version[]; versionOf(s: PageStyle): Version | null; exampleOf(s: PageStyle, v: Version | null): PageExample | null;
  frozen(): boolean; passes(s: PageStyle, skip: string): boolean; visible(): PageStyle[]; activeFilters(): number;
  toast(o: Toast): void; showUnsent(why: string | null): void; remember(): void; setup(s: Service): Promise<void>; sendPicks(): Promise<void>; nudge(el: HTMLElement | null): void;
  togglePick(id: string): void; controlOf(s: PageStyle): Control; paintControl(btn: HTMLButtonElement, s: PageStyle, big: boolean): void;
  control(s: PageStyle, big: boolean): HTMLButtonElement; placeholder(s: PageStyle): HTMLElement;
  picture(s: PageStyle, v: Version, ex: PageExample, eager: boolean): HTMLImageElement; showIn(box: HTMLElement, s: PageStyle, v: Version | null, eager: boolean): void;
  versionToggle(s: PageStyle, cls: string, labels: boolean): HTMLElement | null; setVersion(s: PageStyle, v: Version): void;
  card(s: PageStyle, i: number): HTMLElement; build(): void; paintGrid(): void; paintControls(): void; paintTray(): void; paintChips(): void;
  setFilters(next: Filters): void; toggleIn(list: string[], v: string): string[];
  chip(label: string, n: number, on: boolean, fk: string, run: () => void, icon: string | null): HTMLButtonElement;
  drawFilter(): void; openFilter(): void; walk(): string[]; step(d: number): void; drawDetail(): void; openDetail(id: string, picksOnly?: boolean): void; paintAll(): void;
};

/* eslint-disable no-inner-declarations */
/**
 * The Style Browser's view. `X` is the shell's parts: the review kit `K`, the shell's state `S` (`S.data` is the
 * review as ./review-styles.mts gives it), its elements `el`, `post`, `send`, `draw`, `say`, `frozen`, `addSheet`.
 * The shell calls `first()` once, before it first draws: the view starts there.
 */
export const stylesView: (X: Parts, uses: { styleUiButton: typeof styleUiButton }) => Kind = function stylesView(X, uses) {
  'use strict';
  const K = X.K;
  const { h, ic, fill, plural, store } = K;
  const shell = X.el.shell;
  shell.classList.add('is-styles');

  // ------------------------------------------------------------------------------------------ the skeleton
  const toastBox = h('div', { class: 'toasts sty-toasts' });
  const toasts = K.toaster(toastBox);
  const chips = h('div', { class: 'sty-chips', role: 'group', 'aria-label': 'Services' });
  const count = h('button', { type: 'button', class: 'sty-count', 'data-fk': 'sty-picks', 'aria-haspopup': 'dialog' });
  let reviewingPicks = false;
  const filterBtn = h('button', { class: 'btn sty-fbtn', type: 'button', 'data-fk': 'sty-filter', 'aria-haspopup': 'dialog' });
  const noteEl = h('p', { class: 'sty-note' });
  const head = h('header', { class: 'sty-head' }, h('div', { class: 'sty-head-in' },
    h('div', { class: 'sty-head-text' }, h('h1', { class: 'sty-h1', text: 'Pick your look' }), noteEl), count, filterBtn));
  const custom = h('a', { class: 'sty-custom', href: '#/new-game/style', hidden: true },
    ic('sparkle', 18), h('span', null, 'Create a custom style in Studio'), ic('right', 16));
  const sections = h('div', { class: 'sty-sections' });
  const clearEmpty = h('button', { class: 'btn', type: 'button', 'data-fk': 'sty-clear-empty' }, 'Clear filters');
  const empty = h('div', { class: 'sty-empty', hidden: true }, ic('search', 22), h('b', { text: 'No style fits these filters' }), clearEmpty);
  const scroller = h('div', { class: 'sty-scroll' }, head, h('div', { class: 'sty-in' }, sections, empty, h('p', { class: 'sty-names', text: 'Games, studios and platforms are named only as well-known examples of a style. They belong to their owners, and PixelRiver is not affiliated with them.' })));
  const stage = h('main', { class: 'shell-stage sty-stage', 'aria-label': 'Styles' }, X.el.line, scroller, toastBox);
  sections.before(custom);
  const tray = h('div', { class: 'sty-tray', role: 'list', 'aria-label': 'Your picks' });
  const useBtn = h('button', { class: 'btn btn-lg sty-use', type: 'button', 'data-fk': 'sty-send' });
  const unsent = h('div', { class: 'sty-unsent', role: 'alert', hidden: true });
  const bar = h('div', { class: 'shell-act sty-act' }, unsent, h('div', { class: 'sty-act-in' }, tray, h('p', { class: 'sty-hint', text: 'Each pick becomes a target frame.' }), useBtn));
  const fp = X.addSheet(h('dialog', { class: 'sheet sty-fp', 'aria-labelledby': 'sty-fp-title' }));
  const dt = X.addSheet(h('dialog', { class: 'sheet sty-detail', 'aria-labelledby': 'sty-dt-title' }));

  return {
    SERVICES: ['image', 'models3d', 'blender'],
    VERSIONS: ['imagegen', 'agent'],
    CHIP: { image: ['image', 'Images'], models3d: ['cube', '3D models'], blender: ['box', 'Blender'] },
    SETUP_WORD: { image: 'images', models3d: '3D models', blender: 'Blender' },
    MADE: [['code', 'wand', 'In code'], ['image', 'image', 'Image generation'], ['models', 'cube', '3D models']],
    FAMILY_ICON: { pixel: 'grid', 'illustrative-2d': 'pen', 'graphic-2d': 'circle', 'stylized-3d': 'cube', 'realistic-3d': 'globe', hybrid: 'merge' },
    VERSION_ICON: { imagegen: ['image', 'Image gen'], agent: ['wand', 'Agent-built'] },
    GENRES_FIRST: 10,
    FILTER_KEY: 'pixelriver-styles:filters',

    D: X.S.data,
    BY: new Map(),
    picks: [],
    seen: '',
    F: { now: false, made: [], family: [], genre: [], core: true },
    shown: new Map(),
    askedHere: new Set(),
    busy: null,
    wasFrozen: X.frozen(),
    wasSending: X.S.sending,
    shownId: '',
    moreGenres: false,
    builtKey: '',
    cards: new Map(),
    secs: [],
    dtBtn: null,
    swipe: null,

    // ---------------------------------------------------------------------------------------- the shell's asks
    mark: () => null,
    /** Called once, before the shell first draws: the view starts. */
    first() {
      this.start();
      return null;
    },
    /** The shell asks on every draw: a send under way, or Home going off, shows on the controls. */
    pills() {
      if (this.wasFrozen !== X.frozen() || this.wasSending !== X.S.sending) {
        this.wasFrozen = X.frozen();
        this.wasSending = X.S.sending;
        queueMicrotask(() => this.paintControls());
      }
      return [];
    },
    main: () => null,
    act() {},
    panel: () => null,
    key(k) {
      if (k !== 'f' || fp.open || dt.open) return false;
      this.openFilter();
      return true;
    },
    keys: [],
    /** A poll's view: new pictures, what the owner can run now, a review sent from elsewhere. */
    apply(_prev, next) {
      this.D = next;
      this.BY = new Map(next.styles.map((s) => [s.id, s]));
      // a draft this browser has not seen (a setup request from another device keeps that device's picks) is the newer
      const newer = next.status === 'pending' && JSON.stringify(next.draft) !== this.seen;
      this.seen = JSON.stringify(next.draft);
      const before = JSON.stringify(this.picks);
      this.picks = next.status === 'sent' ? [...next.picks] : (newer ? this.known(next.draft) : this.picks.filter((id) => this.BY.has(id))).slice(0, next.max);
      if (before !== JSON.stringify(this.picks) || next.status === 'sent') this.showUnsent(null);
      if (newer) this.remember();
      for (const s of this.SERVICES) if (this.ready(s)) this.askedHere.delete(s);
      this.paintAll();
    },
    hooks() {
      return {
        cards: () => [...this.cards].filter(([, c]) => !c.el.hidden && !c.el.closest('[hidden]')).map(([id]) => id),
        picks: () => [...this.picks],
        pick: (id) => this.togglePick(id),
        filters: () => ({ ...this.F }),
        setFilters: (o) => this.setFilters({ ...this.F, ...o }),
        openFilter: () => this.openFilter(),
        detail: (id) => this.openDetail(id),
        version: (id, v) => {
          const s = this.BY.get(id);
          if (s && s.examples[v]) this.setVersion(s, v);
        },
        send: () => this.sendPicks(),
      };
    },

    // ---------------------------------------------------------------------------------------- the start
    start() {
      this.BY = new Map(this.D.styles.map((s) => [s.id, s]));
      // the picks so far: this browser's, unless the review kept newer ones (another device's setup request), else the review's
      this.seen = JSON.stringify(this.D.draft);
      const own = this.ownPicks(store.get(this.draftKey()));
      this.picks = this.D.status === 'sent' ? [...this.D.picks] : (own ? this.known(own) : this.known(this.D.draft)).slice(0, this.D.max);
      this.F = this.loadFilters();
      if (X.el.unsent.parentElement) X.el.unsent.parentElement.insertBefore(chips, X.el.unsent);
      shell.append(stage, bar);
      filterBtn.addEventListener('click', () => this.openFilter());
      count.addEventListener('click', () => { if (this.picks[0]) this.openDetail(this.picks[0], true); });
      clearEmpty.addEventListener('click', () => this.setFilters(this.blank()));
      useBtn.addEventListener('click', () => this.sendPicks());
      scroller.addEventListener('scroll', () => head.classList.toggle('stuck', scroller.scrollTop > 8), { passive: true });
      K.fillHelp(X.el.help, [[['F'], 'Filter the styles'], [['←', '/', '→'], 'The previous or next style, in its details'], [['Esc'], 'Close the details or the filter']]);
      dt.addEventListener('close', () => {
        const c = this.cards.get(this.shownId);
        this.shownId = '';
        this.dtBtn = null;
        if (reviewingPicks) { (count.disabled ? filterBtn : count).focus(); return; }
        const open = c ? c.el.querySelector('.sty-open') : null;
        if (open instanceof HTMLElement && !open.closest('[hidden]')) open.focus({ preventScroll: true });
      });
      dt.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        if (ev.target instanceof Element && ev.target.closest('[role="group"]')) return;
        ev.preventDefault();
        this.step(ev.key === 'ArrowLeft' ? -1 : 1);
      });
      // a swipe left or right on the large picture (touch) shows the next or previous style
      dt.addEventListener('pointerdown', (ev) => {
        this.swipe = ev.pointerType === 'touch' && ev.target instanceof Element && ev.target.closest('.sty-dart') ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now() } : null;
      });
      dt.addEventListener('pointerup', (ev) => {
        const s = this.swipe;
        this.swipe = null;
        if (!s || ev.pointerId !== s.id) return;
        const dx = ev.clientX - s.x;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(ev.clientY - s.y) * 1.5 && performance.now() - s.t < 900) this.step(dx < 0 ? 1 : -1);
      });
      dt.addEventListener('pointercancel', () => { this.swipe = null; });
      this.paintAll();
    },
    blank: () => ({ now: false, made: [], family: [], genre: [], core: true }),
    loadFilters() {
      const f = this.blank();
      const saved = store.get(this.FILTER_KEY);
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return f;
      const o = new Map(Object.entries(saved));
      // a saved name no longer on the lists (a genre renamed since) is dropped: a filter no chip shows would hide styles
      const [made, family, genre] = [this.MADE.map((m) => String(m[0])), this.D.families.map((x) => x.id), this.D.genres.map((x) => x.name)];
      return { now: o.get('now') === true, made: this.strings(o.get('made')).filter((x) => made.includes(x)), family: this.strings(o.get('family')).filter((x) => family.includes(x)), genre: this.strings(o.get('genre')).filter((x) => genre.includes(x)), core: o.get('core') !== false };
    },
    strings(v) {
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    },
    draftKey() {
      return `pixelriver-styles:${this.D.review}`;
    },
    /** This browser's saved picks, or null when there are none or the review's draft changed since they were saved. */
    ownPicks(saved) {
      if (Array.isArray(saved)) return saved;
      if (!saved || typeof saved !== 'object' || !('picks' in saved) || !('seen' in saved)) return null;
      return saved.seen === this.seen ? saved.picks : null;
    },
    known(list) {
      return Array.isArray(list) ? list.filter((x) => typeof x === 'string').filter((x) => this.BY.has(x)) : [];
    },

    // ---------------------------------------------------------------------------------------- what a style is
    ready(s) {
      return this.D.abilities[s];
    },
    asked(s) {
      return this.askedHere.has(s) || this.D.asked.includes(s);
    },
    madeOf(s) {
      return s.needs.includes('3d-models') ? 'models' : s.needs.includes('image-gen') ? 'image' : 'code';
    },
    missing(s) {
      return this.SERVICES.filter((x) => x !== 'blender' && s.needs.includes(x === 'image' ? 'image-gen' : '3d-models') && !this.ready(x));
    },
    canNow(s) {
      return this.missing(s).length === 0;
    },
    versions(s) {
      return this.VERSIONS.filter((v) => Boolean(s.examples[v]));
    },
    versionOf(s) {
      const vs = this.versions(s);
      const v = this.shown.get(s.id);
      return v && vs.includes(v) ? v : vs[0] || null;
    },
    exampleOf(s, v) {
      return v ? s.examples[v] || null : null;
    },
    frozen() {
      return X.frozen() || X.S.sending || this.D.status === 'sent';
    },
    /** Whether a style passes the filters, leaving out one group (to count what its chips would show). */
    passes(s, skip) {
      const F = this.F;
      if (skip !== 'core' && F.core && s.tier !== 'core') return false;
      if (skip !== 'now' && F.now && !this.canNow(s)) return false;
      if (skip !== 'made' && F.made.length && !F.made.includes(this.madeOf(s))) return false;
      if (skip !== 'family' && F.family.length && !F.family.includes(s.family)) return false;
      if (skip !== 'genre' && F.genre.length && !s.genres.some((g) => F.genre.includes(g))) return false;
      return true;
    },
    visible() {
      return this.D.styles.filter((s) => this.passes(s, ''));
    },
    activeFilters() {
      return Number(this.F.now) + this.F.made.length + this.F.family.length + this.F.genre.length;
    },

    // ---------------------------------------------------------------------------------------- sends
    toast(o) {
      toasts.show(o);
    },
    remember() {
      if (this.D.status === 'pending') store.set(this.draftKey(), { picks: this.picks, seen: this.seen });
    },
    async setup(s) {
      if (this.frozen() || this.busy || this.asked(s)) return;
      this.busy = s;
      this.paintControls();
      const draft = JSON.stringify(this.picks);
      const r = await X.post({ action: 'setup', service: s, draft });
      this.busy = null;
      if (r.ok) {
        this.seen = draft; // the review keeps these picks now
        this.remember();
        this.askedHere.add(s);
        this.toast({ text: 'Asked your agent', sub: `It sets up ${this.SETUP_WORD[s]} with you.`, icon: 'check' });
        X.say(`Asked your agent to set up ${this.SETUP_WORD[s]}.`);
      } else this.toast({ text: 'Not asked', sub: r.error, icon: 'alert', timeout: 8000 });
      this.paintControls();
    },
    /** A send that did not arrive: the notice above the action row says so, with why and Send again (null: none). */
    showUnsent(why) {
      unsent.hidden = why === null;
      if (why === null) return;
      const again = h('button', { class: 'btn', type: 'button', 'data-fk': 'sty-send-again' }, 'Send again');
      again.addEventListener('click', () => this.sendPicks());
      fill(unsent, ic('alert-circle', 16), h('p', null, h('b', { text: 'Not sent. Your picks are still here.' }), ' ', h('span', { text: why })), again);
    },
    async sendPicks() {
      if (this.frozen() || X.S.sending || !this.picks.length) return;
      const n = this.picks.length;
      const picks = JSON.stringify(this.picks);
      const key = this.draftKey();
      // Send again pressed from the keyboard: the focus goes to the new Send again when this send fails too
      const fromNotice = document.activeElement instanceof Element && unsent.contains(document.activeElement);
      this.showUnsent(null);
      // the shell says nothing of a failed send: the notice is an alert, which says it once, in the Style Browser's words
      const sent = await X.send({ action: 'send', picks }, () => {
        store.set(key, null);
        return { text: `${n} ${plural(n, 'style')} sent`, sub: 'Your agent makes a target frame for each.', icon: 'check' };
      }, '', () => this.D.status === 'sent' && JSON.stringify(this.D.picks) === picks ? {} : null);
      if (!sent && X.S.unsent && !this.frozen() && picks === JSON.stringify(this.picks)) {
        this.showUnsent(X.S.unsent.why || 'Home could not save it.');
        const again = unsent.querySelector('[data-fk="sty-send-again"]');
        if (fromNotice && again instanceof HTMLElement) again.focus();
      }
    },

    // ---------------------------------------------------------------------------------------- picking
    nudge(el) {
      if (!el) return;
      el.classList.remove('nope');
      void el.offsetWidth;
      el.classList.add('nope');
    },
    togglePick(id) {
      const s = this.BY.get(id);
      if (!s || this.frozen()) return;
      const at = this.picks.indexOf(id);
      if (at >= 0) this.picks.splice(at, 1);
      else if (!this.canNow(s)) return;
      else if (this.picks.length >= this.D.max) {
        const c = this.cards.get(id);
        this.nudge(c ? c.el : null);
        this.toast({ text: `Up to ${this.D.max} ${plural(this.D.max, 'pick')}`, sub: 'Remove one first.', icon: 'info', timeout: 3000 });
        return;
      } else this.picks.push(id);
      this.showUnsent(null);
      this.remember();
      X.say(at >= 0 ? `${s.name} removed.` : `${s.name} picked, ${this.picks.length} of ${this.D.max}.`);
      count.classList.remove('bump');
      void count.offsetWidth;
      count.classList.add('bump');
      this.paintControls();
      if (dt.open && reviewingPicks) this.drawDetail();
    },

    // ---------------------------------------------------------------------------------------- the one control
    controlOf(s) {
      if (this.picks.includes(s.id)) return { kind: 'picked', label: 'Picked', short: 'Picked', icon: 'check', service: null };
      const gone = this.missing(s);
      const todo = gone.find((x) => !this.asked(x));
      if (todo) return { kind: 'setup', label: `Request ${this.SETUP_WORD[todo]} setup in Agent Chat`, short: `Request ${this.SETUP_WORD[todo]}`, icon: 'key', service: todo };
      if (gone.length) return { kind: 'asked', label: 'Setup requested in Agent Chat', short: 'Setup requested', icon: 'clock', service: null };
      return { kind: 'pick', label: 'Pick', short: 'Pick', icon: 'plus', service: null };
    },
    paintControl(btn, s, big) {
      const c = this.controlOf(s);
      const busy = Boolean(this.busy && c.service === this.busy);
      btn.className = `btn sty-ctl is-${c.kind}${big ? ' btn-lg sty-ctl-big' : ''}${big && c.kind === 'pick' ? ' btn-primary' : ''}${busy ? ' is-busy' : ''}`;
      btn.disabled = this.frozen() || c.kind === 'asked' || (c.kind === 'setup' && Boolean(this.busy));
      if (c.kind === 'pick' || c.kind === 'picked') btn.setAttribute('aria-pressed', String(c.kind === 'picked'));
      else btn.removeAttribute('aria-pressed');
      btn.setAttribute('aria-label', c.kind === 'pick' || c.kind === 'picked' ? `${c.label}: ${s.name}` : `${s.name}: ${c.label}`);
      btn.setAttribute('data-kind', c.kind);
      fill(btn, ic(c.icon, 16), h('span', { text: big ? c.label : c.short }));
    },
    control(s, big) {
      const btn = h('button', { type: 'button', 'data-fk': `${big ? 'dt' : 'ctl'}-${s.id}`, 'data-id': s.id });
      btn.addEventListener('click', () => {
        const c = this.controlOf(s);
        if (c.kind === 'setup' && c.service) this.setup(c.service);
        else if (c.kind === 'pick' || c.kind === 'picked') this.togglePick(s.id);
      });
      this.paintControl(btn, s, big);
      return btn;
    },

    // ---------------------------------------------------------------------------------------- pictures
    /** The quiet placeholder of a style with no picture (or one that did not load): its family and the way to its details. */
    placeholder(s) {
      return h('div', { class: 'sty-ph', 'aria-hidden': 'true' }, ic(this.FAMILY_ICON[s.family] || 'image', 22), h('span', { text: 'No preview' }));
    },
    /** A picture layer of a style's example; on an error it gives way to the placeholder. */
    picture(s, v, ex, eager) {
      const img = h('img', { class: 'sty-img' + (ex.pixelated ? ' px' : ''), src: ex.src, alt: `${s.name}, ${v === 'agent' ? 'built by an agent' : 'made by an image model'}`, loading: eager ? null : 'lazy', decoding: 'async', draggable: 'false', 'data-v': v });
      img.addEventListener('load', () => img.classList.add('in'));
      img.addEventListener('error', () => {
        const box = img.parentElement;
        img.remove();
        // the version on show did not load: the placeholder, under any other version the toggle brings back
        if (box && !box.querySelector('.sty-img:not(.off)') && !box.querySelector('.sty-ph')) box.prepend(this.placeholder(s));
      });
      return img;
    },
    /** Show version `v` in a picture box (made once a version, then kept): the others fade out. */
    showIn(box, s, v, eager) {
      const ex = this.exampleOf(s, v);
      if (!v || !ex) {
        if (!box.querySelector('.sty-ph')) fill(box, this.placeholder(s));
        return;
      }
      let img = box.querySelector(`.sty-img[data-v="${v}"]`);
      // a version on show takes the placeholder's place (one that then fails puts it back)
      box.querySelector('.sty-ph')?.remove();
      if (!img) {
        img = this.picture(s, v, ex, eager);
        box.append(img);
      }
      for (const other of box.querySelectorAll('.sty-img')) other.classList.toggle('off', other !== img);
    },
    /** The two-version toggle (only when both versions exist). */
    versionToggle(s, cls, labels) {
      const vs = this.versions(s);
      if (vs.length < 2) return null;
      const cur = this.versionOf(s);
      return h('div', { class: cls, role: 'group', 'aria-label': 'Preview only' }, h('span', { text: 'Preview' }), vs.map((v) => {
        const b = h('button', { type: 'button', 'aria-pressed': String(v === cur), 'aria-label': `Preview ${this.VERSION_ICON[v][1]}`, title: `Preview ${this.VERSION_ICON[v][1]}`, 'data-fk': `${cls}-${s.id}-${v}`, 'data-v': v },
          ic(this.VERSION_ICON[v][0], 16), labels ? h('span', { text: this.VERSION_ICON[v][1] }) : null);
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.setVersion(s, v);
        });
        return b;
      }));
    },
    setVersion(s, v) {
      this.shown.set(s.id, v);
      const c = this.cards.get(s.id);
      if (c) {
        this.showIn(c.pic, s, v, true);
        for (const b of c.el.querySelectorAll('.sty-vs button')) b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === v));
      }
      if (dt.open && this.shownId === s.id) this.drawDetail();
    },

    // ---------------------------------------------------------------------------------------- the cards
    card(s, i) {
      const pic = h('div', { class: 'sty-pic' });
      this.showIn(pic, s, this.versionOf(s), i < 9);
      const open = h('button', { class: 'sty-open', type: 'button', 'aria-label': `${s.name}: details`, 'data-fk': `open-${s.id}` });
      open.addEventListener('click', () => this.openDetail(s.id));
      const order = h('span', { class: 'sty-order', 'aria-hidden': 'true' });
      const btn = this.control(s, false);
      const like = this.D.suggested.includes(s.id);
      const el = h('article', { class: 'sty-card' + (like ? ' is-suggested' : ''), 'data-id': s.id, 'data-made': this.madeOf(s), 'aria-label': like ? `${s.name}, looks like your picture` : s.name },
        h('div', { class: 'sty-art' }, pic, open, this.versionToggle(s, 'sty-vs', false), uses.styleUiButton(K, shell, s), order),
        h('div', { class: 'sty-body' },
          h('div', { class: 'sty-who' }, h('h3', { class: 'sty-name', text: s.name }), like ? h('p', { class: 'sty-like' }, ic('sparkle', 12), 'Looks like your picture') : null, h('div', { class: 'sty-tags' }, s.genres.map((g) => h('span', { class: 'sty-tag', text: g })))),
          btn));
      el.style.setProperty('--i', String(Math.min(i, 12)));
      this.cards.set(s.id, { el, order, pic, btn });
      return el;
    },
    /** Every card, by family; built again only when the styles or their pictures change. */
    build() {
      const key = JSON.stringify([this.D.suggested, this.D.styles.map((s) => [s.id, s.examples.imagegen?.src, s.examples.agent?.src])]);
      if (key === this.builtKey) return;
      const first = !this.builtKey;
      this.builtKey = key;
      this.cards.clear();
      this.secs = this.D.families.filter((f) => f.n).map((f) => {
        const list = this.D.styles.filter((s) => s.family === f.id);
        const small = h('small', { class: 'sty-sec-n' });
        const el = h('section', { class: 'sty-sec', 'data-family': f.id, 'aria-label': f.title },
          h('h2', { class: 'sty-sec-h' }, h('span', { text: f.title }), small),
          h('div', { class: 'sty-grid' }, list.map((s, i) => {
            const c = this.card(s, i);
            if (first) c.classList.add('in');
            return c;
          })));
        return { el, small, ids: list.map((s) => s.id) };
      });
      fill(sections, this.secs.map((x) => x.el));
    },
    /** The filters on the cards: a card, and a family with none left, is hidden. */
    paintGrid() {
      let shown = 0;
      for (const sec of this.secs) {
        let n = 0;
        for (const id of sec.ids) {
          const s = this.BY.get(id);
          const c = this.cards.get(id);
          const on = Boolean(s && (this.D.suggested.includes(id) || this.passes(s, '')));
          if (c) c.el.hidden = !on;
          if (on) n++;
        }
        sec.el.hidden = !n;
        sec.small.textContent = String(n);
        shown += n;
      }
      empty.hidden = shown > 0;
      const a = this.activeFilters();
      fill(filterBtn, ic('grid', 16), h('span', { text: 'Filter' }), a ? h('span', { class: 'sty-badge', text: String(a) }) : null);
      filterBtn.classList.toggle('on', a > 0);
      filterBtn.setAttribute('aria-label', a ? `Filter, ${a} on` : 'Filter');
    },
    /** Every control, the counter, the tray, the top bar's chips and the send button, after a pick or a change of state. */
    paintControls() {
      for (const [id, c] of this.cards) {
        const s = this.BY.get(id);
        if (!s) continue;
        const at = this.picks.indexOf(id);
        c.el.classList.toggle('is-picked', at >= 0);
        c.order.textContent = at >= 0 ? String(at + 1) : '';
        this.paintControl(c.btn, s, false);
      }
      const ds = this.BY.get(this.shownId);
      if (this.dtBtn && ds) this.paintControl(this.dtBtn, ds, true);
      count.disabled = !this.picks.length;
      count.setAttribute('aria-label', `Review picks, ${this.picks.length} of ${this.D.max} picked`);
      fill(count, h('b', { text: String(this.picks.length) }), ` of ${this.D.max} picked`, h('span', { class: 'sty-pips', 'aria-hidden': 'true' }, Array.from({ length: this.D.max }, (_, i) => h('i', { class: i < this.picks.length ? 'on' : '' }))));
      this.paintTray();
      this.paintChips();
      const setup = this.SERVICES.filter((s) => !this.ready(s));
      const waiting = setup.filter((s) => this.asked(s)).map((s) => this.SETUP_WORD[s]);
      const hint = waiting.length ? `Setup requested in Agent Chat for ${waiting.join(', ')}.` : setup.length ? 'Setup requests go to Agent Chat.' : '';
      noteEl.textContent = [this.D.note, hint].filter(Boolean).join(' ');
      noteEl.hidden = !noteEl.textContent;
      const sending = X.S.sending;
      const n = this.picks.length;
      K.keepFocus(bar, () => {
        useBtn.className = `btn btn-lg btn-primary sty-use${sending ? ' is-busy' : ''}`;
        useBtn.disabled = !n || this.frozen() || sending;
        fill(useBtn, sending ? 'Sending' : this.D.status === 'sent' ? 'Sent' : 'Use these styles', sending ? null : ic(this.D.status === 'sent' ? 'check' : 'right', 16));
      });
    },
    paintTray() {
      fill(tray, Array.from({ length: this.D.max }, (_, i) => {
        const s = this.BY.get(this.picks[i] || '');
        if (!s) return h('span', { class: 'sty-slot', role: 'listitem', 'aria-label': `Pick ${i + 1}: empty`, text: String(i + 1) });
        const ex = this.exampleOf(s, this.versionOf(s));
        const name = h('span', { class: 'sty-slot-name', text: s.name });
        const thumb = ex ? h('img', { src: ex.src, alt: '', class: ex.pixelated ? 'px' : null, decoding: 'async' }) : null;
        // a thumbnail that does not load gives way to the style's name
        if (thumb) thumb.addEventListener('error', () => thumb.replaceWith(name));
        const b = h('button', { class: 'sty-slot full', type: 'button', 'aria-haspopup': 'dialog', 'aria-label': `Pick ${i + 1}: ${s.name}`, title: s.name, 'data-fk': `slot-${i}` },
          thumb || name, h('span', { class: 'sty-k', text: String(i + 1) }));
        b.addEventListener('click', () => this.openDetail(s.id, true));
        return h('span', { role: 'listitem' }, b);
      }));
    },
    paintChips() {
      K.keepFocus(chips, () => fill(chips, this.SERVICES.map((s) => {
        const [icon, label] = this.CHIP[s];
        if (this.ready(s)) return h('span', { class: 'sty-chip is-ready', title: `${label}: ready`, 'aria-label': `${label}: ready` }, ic(icon, 15), h('span', { class: 'sty-chip-l', text: label }), h('i', { class: 'sty-lamp' }));
        if (this.asked(s)) return h('span', { class: 'sty-chip is-asked', title: `${label}: asked your agent`, 'aria-label': `${label}: asked your agent` }, ic(icon, 15), h('span', { class: 'sty-chip-l', text: 'Requested' }), ic('clock', 15));
        // On small screens the service icons stay distinct.
        const b = h('button', { class: `sty-chip is-setup${this.busy === s ? ' is-busy' : ''}`, type: 'button', 'data-fk': `setup-${s}`, disabled: this.frozen() || Boolean(this.busy), title: `Request ${this.SETUP_WORD[s]} setup`, 'aria-label': `Request ${this.SETUP_WORD[s]} setup` },
          ic('key', 15), ic(icon, 15, 'sty-chip-svc'), h('span', { class: 'sty-chip-l', text: `Request ${this.SETUP_WORD[s]}` }));
        b.addEventListener('click', () => this.setup(s));
        return b;
      })));
    },

    // ---------------------------------------------------------------------------------------- the filter panel
    setFilters(next) {
      this.F = next;
      store.set(this.FILTER_KEY, next);
      this.paintGrid();
      if (fp.open) this.drawFilter();
    },
    toggleIn(list, v) {
      return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
    },
    chip(label, n, on, fk, run, icon) {
      const b = h('button', { class: `sty-fchip${n ? '' : ' zero'}`, type: 'button', 'aria-pressed': String(on), 'data-fk': fk },
        icon ? ic(icon, 15) : null, h('span', { text: label }), h('span', { class: 'n', text: String(n) }));
      b.addEventListener('click', run);
      return b;
    },
    drawFilter() {
      const F = this.F;
      const D = this.D;
      // the genre list, most used first: the first GENRES_FIRST and any picked one, the rest behind More
      const first = D.genres.slice(0, this.GENRES_FIRST);
      const shownGenres = this.moreGenres ? D.genres : [...first, ...D.genres.slice(this.GENRES_FIRST).filter((g) => F.genre.includes(g.name))];
      const hasMore = D.genres.length > shownGenres.length;
      const shown = this.visible().length;
      const close = h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Close', 'data-fk': 'sty-fp-x' }, ic('x', 18));
      close.addEventListener('click', () => fp.close());
      const nowSwitch = h('button', { class: 'sty-sw', type: 'button', role: 'switch', 'aria-checked': String(F.now), 'data-fk': 'sty-now' }, h('span', { text: 'I can make it now' }), h('i', { 'aria-hidden': 'true' }));
      nowSwitch.addEventListener('click', () => this.setFilters({ ...this.F, now: !this.F.now }));
      const more = hasMore || this.moreGenres ? h('button', { class: 'btn btn-ghost sty-more', type: 'button', 'data-fk': 'sty-more-genres' }, this.moreGenres ? 'Fewer' : 'More') : null;
      if (more) more.addEventListener('click', () => { this.moreGenres = !this.moreGenres; this.drawFilter(); });
      const clear = h('button', { class: 'btn btn-lg', type: 'button', 'data-fk': 'sty-clear', disabled: !this.activeFilters() && F.core }, 'Clear');
      clear.addEventListener('click', () => this.setFilters(this.blank()));
      const apply = h('button', { class: 'btn btn-lg btn-primary sty-show', type: 'button', 'data-fk': 'sty-apply', disabled: !shown }, `Show ${shown} ${plural(shown, 'style')}`);
      apply.addEventListener('click', () => fp.close());
      K.keepFocus(fp, () => fill(fp,
        h('div', { class: 'sty-fp-head' }, h('h2', { id: 'sty-fp-title', text: 'Filter' }), close),
        h('div', { class: 'sty-fp-body', tabindex: '-1', autofocus: true },
          h('div', { class: 'sty-fg' }, h('h3', { class: 'eyebrow', text: 'Styles' }),
            h('div', { class: 'seg sty-seg', role: 'group', 'aria-label': 'Styles' },
              this.segBtn(`Core · ${this.countIn('core', (s) => s.tier === 'core')}`, F.core, 'sty-core', true), this.segBtn(`All · ${this.countIn('core', () => true)}`, !F.core, 'sty-all', false))),
          h('div', { class: 'sty-fg' }, nowSwitch),
          h('div', { class: 'sty-fg' }, h('h3', { class: 'eyebrow', text: 'How it is made' }),
            h('div', { class: 'sty-fchips' }, this.MADE.map(([m, icon, label]) => this.chip(label, this.countIn('made', (s) => this.madeOf(s) === m), F.made.includes(m), `made-${m}`, () => this.setFilters({ ...this.F, made: this.toggleIn(this.F.made, m) }), icon)))),
          h('div', { class: 'sty-fg' }, h('h3', { class: 'eyebrow', text: 'Family' }),
            h('div', { class: 'sty-fchips' }, D.families.map((f) => this.chip(f.title, this.countIn('family', (s) => s.family === f.id), F.family.includes(f.id), `family-${f.id}`, () => this.setFilters({ ...this.F, family: this.toggleIn(this.F.family, f.id) }), null)))),
          h('div', { class: 'sty-fg' }, h('h3', { class: 'eyebrow', text: 'Genre' }),
            h('div', { class: 'sty-fchips' }, shownGenres.map((g) => this.chip(g.name, this.countIn('genre', (s) => s.genres.includes(g.name)), F.genre.includes(g.name), `genre-${g.name}`, () => this.setFilters({ ...this.F, genre: this.toggleIn(this.F.genre, g.name) }), null)), more))),
        h('div', { class: 'sty-fp-foot' }, clear, apply)));
    },
    /** How many styles pass the filters but `group`'s, and `test`. */
    countIn(group, test) {
      return this.D.styles.filter((s) => this.passes(s, group) && test(s)).length;
    },
    segBtn(label, on, fk, core) {
      const b = h('button', { class: 'seg-btn', type: 'button', 'aria-pressed': String(on), 'data-fk': fk }, label);
      b.addEventListener('click', () => this.setFilters({ ...this.F, core }));
      return b;
    },
    openFilter() {
      if (fp.open) return;
      this.drawFilter();
      fp.showModal();
    },

    // ---------------------------------------------------------------------------------------- the detail
    /** The styles the detail walks through: the ones on show, and the one shown when the filters hide it. */
    walk() {
      const list = reviewingPicks ? this.picks : this.visible().map((s) => s.id);
      return list.includes(this.shownId) || !this.shownId ? list : [this.shownId, ...list];
    },
    step(d) {
      const list = this.walk();
      if (list.length < 2) return;
      const i = list.indexOf(this.shownId);
      this.shownId = list[(i + d + list.length) % list.length];
      this.drawDetail();
    },
    drawDetail() {
      const s = this.BY.get(this.shownId);
      if (!s) {
        if (dt.open) dt.close();
        return;
      }
      const v = this.versionOf(s);
      const ex = this.exampleOf(s, v);
      const box = h('div', { class: 'sty-dpic' });
      this.showIn(box, s, v, true);
      const many = this.walk().length > 1;
      const close = h('button', { class: 'btn btn-ghost btn-icon sty-nav', type: 'button', 'aria-label': 'Close', 'data-fk': 'sty-dt-x' }, ic('x', 18));
      close.addEventListener('click', () => dt.close());
      this.dtBtn = this.control(s, true);
      const btn = this.dtBtn;
      K.keepFocus(dt, () => fill(dt,
        h('div', { class: 'sty-dt-head' }, h('h2', { id: 'sty-dt-title', text: s.name }), this.navBtn('left', 'Previous style', -1, many), this.navBtn('right', 'Next style', 1, many), close),
        h('div', { class: 'sty-dt-body', tabindex: '-1', autofocus: true },
          h('div', { class: 'sty-dart' }, box),
          h('div', { class: 'sty-dmeta' }, this.versionToggle(s, 'sty-dvs', true), uses.styleUiButton(K, shell, s), ex ? h('p', { class: 'sty-line', text: ex.line }) : null),
          h('div', { class: 'sty-drow' },
            h('div', { class: 'sty-dtext' },
              this.D.suggested.includes(s.id) ? h('p', { class: 'sty-like' }, ic('sparkle', 12), 'Looks like your picture') : null,
              h('p', { class: 'sty-desc', text: s.description }),
              h('ul', { class: 'sty-tells' }, s.tells.map((t) => h('li', { text: t }))),
              h('div', { class: 'sty-tags' }, s.genres.map((g) => h('span', { class: 'sty-tag', text: g })))),
            h('div', { class: 'sty-dside' }, btn)))));
    },
    navBtn(icon, label, d, on) {
      const b = h('button', { class: 'btn btn-icon sty-nav', type: 'button', 'aria-label': label, title: label, 'data-fk': `sty-${icon}`, disabled: !on }, ic(icon, 18));
      b.addEventListener('click', () => this.step(d));
      return b;
    },
    openDetail(id, picksOnly = false) {
      if (!this.BY.has(id)) return;
      reviewingPicks = picksOnly;
      this.shownId = id;
      this.drawDetail();
      if (!dt.open) dt.showModal();
    },

    // ---------------------------------------------------------------------------------------- drawing
    paintAll() {
      custom.hidden = !this.D.customStyle;
      shell.classList.toggle('sty-sent', this.D.status === 'sent');
      this.build();
      this.paintGrid();
      this.paintControls();
      if (fp.open) this.drawFilter();
      if (dt.open) this.drawDetail();
    },
  };
};

/**
 * The Style Browser's styles, after the review's: its theme, its place in the shell (no strip, no tools row, no panel;
 * its own stage and action row), the top bar's service chips, the head, the cards, the action row with the picks, the
 * filter panel and the detail sheet. Phone and tablet portrait: one and two columns, the sheets full width.
 *
 * The theme: always the dark brand look (night tokens, the violet-to-cyan line under the top bar), whatever the system's.
 * The night goes on the root element while the page holds the Style Browser's shell (named from its first paint), so the
 * ground, sheets, toasts and scroll bars are night too; leaving removes the shell, and Home follows the system again.
 */
export const STYLES_CSS = `<style>
:root:has(.app.review[data-review="styles"]){color-scheme:dark;${NIGHT}}
:root:has(.app.review[data-review="styles"]) .app.review{--rv-tint:rgba(0,0,0,0)}:root:has(.app.review[data-review="styles"]) .app.review .sstage{background:var(--stage)}
.app.review.is-styles{--strip-w:0px;--rv-tools-h:0px;--panel-w:0px}
.app.review.is-styles>.rstrip,.app.review.is-styles>.rv-tools,.app.review.is-styles>.rv-main,.app.review.is-styles>.rv-act,.app.review.is-styles>.rv-panel,.is-styles .rv-pills,.is-styles .rv-where,.is-styles [data-fk="rv-help"]{display:none}
.is-styles .rv-top{grid-template-columns:minmax(0,1fr) auto}
.is-styles .rv-top .top-actions{display:flex;align-items:center;gap:var(--sp-2);min-width:0}
.sty-chips{display:flex;align-items:center;gap:6px;min-width:0}
.sty-chip{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 10px;border:1px solid transparent;border-radius:var(--r-pill);background:none;color:var(--bar-text);font:600 var(--fs-small)/1 var(--font-ui);white-space:nowrap}
.sty-lamp{flex:none;width:6px;height:6px;border-radius:50%}
.sty-chip.is-ready .sty-lamp{background:var(--acc);box-shadow:0 0 6px var(--acc)}
.sty-chip.is-asked .sty-lamp{background:var(--edt);animation:sty-breathe 1.6s ease-in-out infinite}
.sty-chip.is-setup{min-height:44px;padding:0 14px;border-color:var(--edt-line);background:var(--edt-soft);color:var(--edt);cursor:pointer;transition:background var(--t-fast) var(--ease)}
.sty-chip.is-setup:hover{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--edt-soft)}
.sty-chip.is-setup:disabled{opacity:.6;cursor:default}
.sty-chip .sty-chip-svc{display:none}
.is-styles .rv-home{min-height:44px;padding:0 14px 0 10px;border:1px solid var(--bar-line);border-radius:var(--r-pill);background:var(--bar-fill);color:var(--bar-text)}
.is-styles .rv-top .rv-home:hover{border-color:var(--line-field);background:var(--surface-3);color:var(--bar-strong)}
.app.review.is-styles .rv-unsent{display:none}
.app.review.is-styles .rv-top:has(.rv-unsent){padding-bottom:0}
@keyframes sty-breathe{50%{opacity:.35}}
.sty-stage{display:flex;flex-direction:column;background-color:var(--bg);background-image:radial-gradient(circle at 15% 0%,var(--wash-a),transparent 55%),radial-gradient(circle at 100% 100%,var(--wash-b),transparent 55%)}
.sty-stage>.rv-line{flex:none}
.sty-scroll{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
.sty-head{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid transparent;transition:border-color var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease)}
.sty-head.stuck{border-bottom-color:var(--line);box-shadow:var(--shadow-md)}
.sty-head-in,.sty-in,.sty-act-in{width:100%;max-width:1240px;margin:0 auto;padding-left:var(--sp-5);padding-right:var(--sp-5)}
.sty-head-in{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-3) var(--sp-4);padding-top:var(--sp-4);padding-bottom:var(--sp-4)}
.sty-head-text{flex:1 1 auto;min-width:0}
.sty-h1{margin:0;font:700 var(--fs-display)/1.05 var(--font-brand);letter-spacing:-.03em;word-spacing:-.22em;transition:font-size var(--t-base) var(--ease)}
.sty-head.stuck .sty-h1{font-size:var(--fs-head)}
.sty-note{margin:6px 0 0;color:var(--muted);font-size:var(--fs-read);overflow-wrap:anywhere}
.sty-head.stuck .sty-note{display:none}
.sty-count{display:inline-flex;align-items:center;gap:10px;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:var(--r-pill);background:var(--surface-1);color:var(--text);font:700 var(--fs-read)/1 var(--font-brand);word-spacing:-.25em;font-variant-numeric:tabular-nums;white-space:nowrap}
.sty-count:enabled{cursor:pointer}.sty-count:enabled:after{content:'›'}.sty-count b{color:var(--accent-text)}
.sty-count.bump b{display:inline-block;animation:sty-bump .45s var(--ease-pop)}
@keyframes sty-bump{40%{transform:scale(1.4)}}
.sty-pips{display:flex;gap:4px}
.sty-pips i{width:8px;height:8px;border-radius:50%;background:var(--surface-3);transition:background var(--t-base) var(--ease)}
.sty-pips i.on{background:var(--accent-text);box-shadow:var(--glow-violet)}
.sty-fbtn{min-height:44px;padding:0 18px;border-radius:var(--r-pill);font-size:var(--fs-read)}
.sty-fbtn.on{border-color:var(--accent-line)}
.sty-badge{display:grid;place-items:center;min-width:22px;height:22px;padding:0 6px;border-radius:var(--r-pill);background:var(--accent);color:var(--accent-ink);font:700 var(--fs-small)/1 var(--font-ui);animation:sty-pop .35s var(--ease-pop)}
@keyframes sty-pop{from{transform:scale(0)}}
.sty-in{padding-top:var(--sp-2);padding-bottom:var(--sp-7)}
.sty-custom:not([hidden]){display:flex;align-items:center;gap:var(--sp-3);color:var(--accent-text);min-height:44px}
.sty-custom span{flex:1}
.sty-sec{margin:0 0 var(--sp-6)}.sty-names{max-width:64ch;margin:var(--sp-6) auto 0;color:var(--faint);font-size:var(--fs-small);line-height:1.5;text-align:center}
.sty-sec-h{display:flex;align-items:baseline;gap:var(--sp-2);margin:var(--sp-3) 0 var(--sp-4);color:var(--muted);font:700 var(--fs-title)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.sty-sec-n{color:var(--faint);font:600 var(--fs-small)/1 var(--font-ui);word-spacing:0;font-variant-numeric:tabular-nums}
.sty-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:var(--sp-5)}
.sty-card{position:relative;display:flex;flex-direction:column;min-width:0;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);transition:border-color var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
@media (hover:hover){.sty-card:hover{border-color:var(--line-strong);box-shadow:var(--shadow-md);transform:translateY(-2px)}.sty-card:hover .sty-img{transform:scale(1.025)}}
.sty-card.is-picked{border-color:var(--accent-line);box-shadow:0 0 0 3px var(--accent-soft),var(--glow-violet)}
.sty-card.in{animation:sty-in .5s var(--ease) backwards;animation-delay:calc(var(--i,0) * 45ms)}
@keyframes sty-in{from{opacity:0;transform:translateY(14px) scale(.985)}}
.sty-card.nope{animation:sty-nope .42s var(--ease)}
@keyframes sty-nope{20%{transform:translateX(-6px) rotate(-.6deg)}40%{transform:translateX(5px) rotate(.4deg)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
.sty-art{position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:var(--r-lg) var(--r-lg) 0 0;background:var(--stage)}
.sty-pic,.sty-dpic{position:absolute;inset:0}
.sty-art:has(.sty-ph):not(:has(.sty-vs)){aspect-ratio:auto;min-height:120px}
.sty-art .sty-ui-button{position:absolute;bottom:8px;right:8px;z-index:2;min-height:44px;color:white;background:var(--tag);border-radius:var(--r-pill);padding:0 12px;font-size:var(--fs-small)}
.sty-img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;opacity:0;user-select:none;-webkit-user-drag:none;transition:opacity .28s var(--ease),transform .6s var(--ease)}
.sty-img.in{opacity:1}.sty-img.off{opacity:0}
.sty-img.px,.sty-slot img.px{image-rendering:pixelated}
.sty-open{position:absolute;inset:0;z-index:1;width:100%;border:0;background:none;cursor:zoom-in}
.sty-open:focus-visible{outline:2px solid var(--focus);outline-offset:-3px}
.sty-ph{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:var(--sp-4);text-align:center;color:var(--faint);background:radial-gradient(120% 90% at 30% 20%,var(--accent-soft),transparent 60%),radial-gradient(90% 80% at 85% 90%,var(--info-soft),transparent 60%),var(--stage)}
.sty-ph span{color:var(--muted);font:700 var(--fs-read)/1.25 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em;overflow-wrap:anywhere}
.sty-vs{position:absolute;left:8px;bottom:8px;z-index:2;display:inline-flex;gap:2px;padding:3px;border-radius:var(--r-pill);background:var(--tag);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.sty-vs button{display:grid;place-items:center;width:42px;height:40px;border:0;border-radius:var(--r-pill);background:transparent;color:rgba(255,255,255,.72);cursor:pointer;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.sty-vs button[aria-pressed="true"]{background:#fff;color:var(--bar-bg)}
.sty-order{position:absolute;right:10px;top:10px;z-index:2;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--accent);color:var(--accent-ink);font:700 var(--fs-read)/1 var(--font-brand);box-shadow:0 0 0 3px rgba(255,255,255,.2),var(--glow-violet);transform:scale(0) rotate(-30deg);transition:transform .38s var(--ease-pop);pointer-events:none}
.sty-card.is-picked .sty-order{transform:none}
.sty-body{display:flex;align-items:center;gap:var(--sp-3);padding:12px 12px 12px var(--sp-4)}
.sty-who{flex:1 1 auto;min-width:0}
.sty-name{margin:0;font:700 var(--fs-title)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.22em;overflow-wrap:anywhere;text-wrap:balance}
.sty-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.sty-like{display:inline-flex;align-items:center;gap:4px;margin-top:6px;padding:2px 8px;border-radius:var(--r-pill);background:var(--accent-soft);color:var(--accent-text);font:600 var(--fs-small)/1.4 var(--font-ui)}.sty-card.is-suggested{border-color:var(--accent-line)}
.sty-detail .sty-tags{gap:6px}.sty-detail .sty-tag{height:30px;padding:0 12px;font-size:var(--fs-ui)}
.sty-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);white-space:nowrap}
.sty-ctl{flex:none;min-height:44px;min-width:44px;padding:0 16px;border-radius:var(--r-lg);font-size:var(--fs-ui)}
.sty-ctl.is-picked{border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--accent-text)}
.sty-ctl.is-setup{border-color:var(--edt-line);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);color:var(--edt)}
.sty-ctl.is-asked:disabled{opacity:1;border-color:var(--line);background:var(--surface-1);color:var(--muted)}
.sty-ctl .ic{transition:transform .3s var(--ease-pop)}.sty-ctl.is-picked .ic{transform:rotate(360deg)}
.sty-empty{display:flex;flex-direction:column;align-items:center;gap:var(--sp-3);padding:var(--sp-7) var(--sp-4);border:1px dashed var(--line-strong);border-radius:var(--r-lg);color:var(--muted);text-align:center}
.sty-empty b{color:var(--text);font:700 var(--fs-title)/1.2 var(--font-brand);word-spacing:-.2em}
.sty-toasts{top:12px}
.app.review.is-styles>.sty-act{flex-direction:column;align-items:stretch;height:auto;padding:0;border-top:1px solid var(--line);background:var(--glass);-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2);box-shadow:var(--shadow-md)}
.sty-act-in{display:flex;align-items:center;gap:var(--sp-4);min-height:76px;padding-top:var(--sp-3);padding-bottom:max(var(--sp-3),env(safe-area-inset-bottom))}
.sty-unsent{display:flex;align-items:center;gap:var(--sp-3);width:100%;max-width:1240px;margin:0 auto;padding:var(--sp-2) var(--sp-5);border-bottom:1px solid var(--rej-line);background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);color:var(--text)}
.sty-unsent[hidden]{display:none}.sty-unsent>.ic{flex:none;color:var(--rej)}
.sty-unsent p{flex:1 1 auto;min-width:0;margin:0;overflow-wrap:anywhere}
.sty-unsent p span{color:var(--muted)}
.sty-unsent .btn{flex:none;min-height:44px}
.sty-tray{display:flex;gap:8px;flex:none}
.sty-slot{position:relative;display:grid;place-items:center;width:72px;height:44px;padding:0;overflow:hidden;border:1.5px dashed var(--line-strong);border-radius:var(--r-md);background:var(--surface-1);color:var(--faint);font:700 var(--fs-small)/1 var(--font-brand)}
.sty-slot.full{border:1.5px solid var(--accent-line);cursor:pointer;animation:sty-slot .4s var(--ease-pop)}
@keyframes sty-slot{from{transform:scale(.6);opacity:0}}
.sty-slot img{display:block;width:100%;height:100%;object-fit:cover}
.sty-slot-name{padding:0 4px;color:var(--muted);font:600 var(--fs-micro)/1.1 var(--font-ui);text-align:center;overflow:hidden}
.sty-k{position:absolute;left:4px;top:3px;display:grid;place-items:center;width:16px;height:16px;border-radius:50%;background:var(--accent);color:var(--accent-ink);font:700 var(--fs-micro)/1 var(--font-brand)}
.sty-hint{flex:1 1 auto;min-width:0;margin:0;color:var(--muted);font-size:var(--fs-ui)}
.sty-use{flex:none;min-height:48px;padding:0 22px;border-radius:var(--r-lg);font-size:var(--fs-read)}
.sheet.sty-fp{margin:0 0 0 auto;width:min(420px,100vw);height:100dvh;max-height:100dvh;border-width:0 0 0 1px;border-radius:0}
.sheet.sty-fp[open]{animation:sty-slide .3s var(--ease)}
@keyframes sty-slide{from{opacity:0;transform:translateX(40px)}}
.sty-fp-head,.sty-dt-head{position:relative;flex:none;display:flex;align-items:center;gap:var(--sp-2);padding:var(--sp-3) var(--sp-3) var(--sp-3) var(--sp-5)}
.sty-dt-head{border-bottom:1px solid var(--line)}
.sty-fp-head h2,.sty-dt-head h2{flex:1 1 auto;min-width:0;margin:0;font:700 var(--fs-head)/1.1 var(--font-brand);letter-spacing:-.02em;word-spacing:-.22em;overflow-wrap:anywhere}
.sty-fp-head .btn,.sty-nav{min-width:44px;min-height:44px}
.sty-fp-body{flex:1 1 auto;min-height:0;overflow:auto;padding:0 var(--sp-5) var(--sp-5);overscroll-behavior:contain}
.sty-fg{padding:var(--sp-4) 0;border-top:1px solid var(--line-soft)}
.sty-fg:first-child{border-top:0}.sty-fg h3{margin:0 0 10px}
.sty-fchips{display:flex;flex-wrap:wrap;gap:8px}
.sty-fchip{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:var(--r-pill);background:var(--surface-2);color:var(--text);font:600 var(--fs-ui)/1 var(--font-ui);cursor:pointer;transition:background var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),transform var(--t-press) var(--ease)}
.sty-fchip:active{transform:scale(.96)}
.sty-fchip .n{color:var(--faint);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.sty-fchip[aria-pressed="true"]{border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1)}
.sty-fchip[aria-pressed="true"] .n,.sty-fchip[aria-pressed="true"] .ic{color:var(--accent-text)}
.sty-fchip.zero:not([aria-pressed="true"]){opacity:.45}
.sty-more{min-height:44px}
.sty-sw{display:flex;align-items:center;gap:var(--sp-3);width:100%;min-height:52px;padding:0;border:0;background:none;color:var(--text);font:600 var(--fs-read)/1.2 var(--font-ui);text-align:left;cursor:pointer}
.sty-sw span{flex:1}
.sty-sw i{flex:none;position:relative;width:46px;height:28px;border-radius:var(--r-pill);background:var(--surface-3);transition:background var(--t-base) var(--ease)}
.sty-sw i::after{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:var(--shadow-sm);transition:transform .3s var(--ease-pop)}
.sty-sw[aria-checked="true"] i{background:var(--accent)}
.sty-sw[aria-checked="true"] i::after{transform:translateX(18px)}
.sty-seg{display:flex}
.sty-seg .seg-btn{flex:1;justify-content:center;height:44px}
.sty-fp-foot{flex:none;display:flex;gap:var(--sp-3);padding:var(--sp-4) var(--sp-5) max(var(--sp-4),env(safe-area-inset-bottom));border-top:1px solid var(--line)}
.sty-fp-foot .btn{min-height:48px;font-size:var(--fs-read)}
.sty-fp-foot .sty-show{flex:1}
.sheet.sty-detail{width:min(1080px,calc(100vw - 32px))}
.sty-dt-body{flex:1 1 auto;min-height:0;overflow:auto;padding:var(--sp-5);overscroll-behavior:contain}
.sty-fp-body:focus,.sty-dt-body:focus{outline:none}
.sty-dart{position:relative;aspect-ratio:16/9;max-height:56dvh;margin:0 auto;overflow:hidden;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--stage);touch-action:pan-y}
.sty-dart .sty-img{object-fit:contain}
.sty-dmeta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-4);margin:var(--sp-3) 0 0}
.sty-vs>span,.sty-dvs>span{align-self:center;padding:0 6px;font-size:var(--fs-small)}.sty-vs>span{color:#fff}
.sty-dvs{display:inline-flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:var(--r-md);background:var(--well);box-shadow:inset 0 0 0 1px var(--line)}
.sty-dvs button{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 12px;border:0;border-radius:var(--r-sm);background:none;color:var(--muted);font:600 var(--fs-ui)/1 var(--font-ui);cursor:pointer}
.sty-dvs button[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.sty-line{margin:0;color:var(--muted);font:400 var(--fs-small)/1.4 var(--font-code)}
.sty-drow{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:var(--sp-6);align-items:start;margin-top:var(--sp-5)}
.sty-desc{margin:0 0 var(--sp-3);max-width:60ch;font-size:var(--fs-read);line-height:1.55}
.sty-tells{margin:0 0 var(--sp-3);padding:0 0 0 18px;color:var(--muted);font-size:var(--fs-ui);line-height:1.5}
.sty-tells li{margin:2px 0}
.sty-dside{display:flex;flex-direction:column}
.sty-ctl-big{width:100%;white-space:normal;min-height:52px;font-size:var(--fs-read)}
@media (max-width:1000px){.sty-hint{display:none}.sty-act-in{justify-content:space-between}.sty-drow{grid-template-columns:minmax(0,1fr);gap:var(--sp-4)}}
@media (max-width:900px){.sty-chip-l{display:none}.sty-chip.is-setup .sty-chip-l{display:inline}.sheet.sty-fp,.sheet.sty-detail{width:100vw;height:100dvh;max-height:100dvh;margin:0;border:0}.sty-dart{max-height:none}}
@media (max-width:640px){
.sty-head-in,.sty-in,.sty-act-in{padding-left:var(--sp-4);padding-right:var(--sp-4)}
.sty-tray{display:none}
.sty-use{flex:1}
.sty-pips{display:none}
.sty-chip.is-setup .sty-chip-l{display:none}
.sty-chip.is-setup .sty-chip-svc{display:block}
.sty-unsent{padding-left:var(--sp-4);padding-right:var(--sp-4)}
.sty-chip{padding:0 6px}
.sty-chip.is-setup{padding:0 10px}
.is-styles .rv-home .lbl{display:none}
.is-styles .rv-home{min-width:44px;padding:0}
.sty-dt-body,.sty-fp-body{padding-left:var(--sp-4);padding-right:var(--sp-4)}
}
@media (pointer:coarse){.sty-vs button{width:44px;height:44px}}
</style>`;
