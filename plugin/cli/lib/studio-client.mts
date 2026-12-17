// The CLI sends these two self-contained functions to separate browsing contexts.
// The sandboxed game can acknowledge edits. It cannot author the download.
import type { Setting, StudioFile, StudioChange, Scalar } from './studio-core.mts';
import { validSetting, studioPatch } from './studio-core.mts';

export function previewBridge() {
  type River = {send: (msg: {type: string, payload: unknown}) => {ok:boolean}};
  const game = () => (window as Window & { river?: River }).river;
  addEventListener('message', e => {
    const { type, payload } = e.data ?? {};
    if (e.source !== parent || !['restore','mute','mode','restart','apply'].includes(type)) return;
    const result = game()?.send({type, payload});
    parent.postMessage({studio: result?.ok ? 'applied' : 'failed'}, '*');
  });
  const start = () => {
    if (game()) parent.postMessage({studio:'ready'}, '*');
    else setTimeout(start, 70);
  };
  start();
}

export async function studioClient() {
  const get = (id:string) => document.getElementById(id)!;
  const make = <K extends keyof HTMLElementTagNameMap>(tag:K, text = '') => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const source:StudioFile & { playable:boolean } = await (await fetch('settings.json')).json();
  const frame = get('game') as HTMLIFrameElement;
  const note = (message:string) => { get('note').textContent = message; };
  const list = get('fields');
  const search = get('search') as HTMLInputElement;
  const download = get('download') as HTMLButtonElement;
  const history:StudioChange[][] = [[]];
  let cursor = 0;
  let ready = false;
  let editing = false;
  let muted = true;
  const send = (type:string, payload:unknown = {}) => {
    if (ready) frame.contentWindow?.postMessage({type,payload}, '*');
  };
  const settings = () => Object.fromEntries(source.objects.map(o => [o.id, Object.fromEntries(
    Object.entries(o.fields).map(([key, f]) => [key, history[cursor].find(c => c.id === o.id && c.key === key)?.value ?? f.value])
  )]));
  const summary = () => {
    const count = history[cursor].length;
    download.disabled = !count;
    download.textContent = count ? 'Save ' + count + (count === 1 ? ' edit' : ' edits') + ' for phone' : 'Save edits for phone';
    (get('undo') as HTMLButtonElement).disabled = !cursor;
    (get('redo') as HTMLButtonElement).disabled = cursor === history.length - 1;
    get('count').textContent = count ? count + ' changed' : 'As exported';
  };
  const control = (id:string, key:string, spec:Setting) => {
    const row = make('div');
    row.className = 'row';
    const name = spec.label || key;
    const value = history[cursor].find(c => c.id === id && c.key === key)?.value ?? spec.value;
    const field = spec.type === 'enum' ? make('select') : make('input');
    const numeric = spec.type === 'number';
    const toggle = spec.type === 'boolean';
    const output = make('output');
    if (field instanceof HTMLSelectElement) {
      for (const option of spec.options || []) field.append(make('option', option));
    } else {
      field.type = toggle ? 'checkbox' : numeric ? (spec.min != null && spec.max != null ? 'range' : 'number') : spec.type === 'color' ? 'color' : 'text';
      if (numeric) {
        if (spec.max != null) field.max = String(spec.max);
        if (spec.min != null) field.min = String(spec.min);
        field.step = spec.step ? String(spec.step) : 'any';
      }
      if (toggle) field.checked = !!value;
      if (spec.type === 'text') field.maxLength = spec.max || 250;
    }
    field.value = String(value);
    field.setAttribute('aria-label', name);
    const reset = make('button','↺');
    reset.title = 'Reset ' + name;
    reset.setAttribute('aria-label', reset.title);
    const preview = (next:Scalar) => {
      if (!validSetting(spec,next)) return;
      output.textContent = numeric ? String(next) + (spec.unit || '') : '';
      reset.disabled = next === spec.value;
      send('apply',{id,scope:'instance',changes:{[key]:next}});
    };
    const change = (next:Scalar) => {
      if (!validSetting(spec,next)) { note('Check ' + name + ' and try again.'); render(); return; }
      const changes = history[cursor].filter(c => c.id !== id || c.key !== key);
      if (next !== spec.value) changes.push({id,key,before:spec.value,value:next});
      if (changes.length > 500) { note('Save these changes before editing more controls.'); refresh(); return; }
      history.splice(cursor+1, history.length,changes);
      if (history.length > 100) history.shift();
      cursor = history.length - 1;
      preview(next);
      summary();
    };
    const read = () => toggle ? (field as HTMLInputElement).checked : numeric ? (field as HTMLInputElement).valueAsNumber : field.value;
    field.oninput = () => preview(read());
    field.onchange = () => change(read());
    reset.onclick = () => { change(spec.value); render(); };
    output.textContent = numeric ? String(value) + (spec.unit || '') : '';
    reset.disabled = value === spec.value;
    const title = make('span',name);
    title.title = spec.help || key;
    row.append(title,field,output,reset);
    return row;
  };
  function render() {
    list.replaceChildren();
    const needle = search.value.trim().toLowerCase();
    for (const o of source.objects) {
      const groups = new Map<string,HTMLElement>();
      for (const [key,spec] of Object.entries(o.fields)) {
        const group = spec.group && spec.group !== o.label ? o.label + ' · ' + spec.group : o.label;
        if (![group,key,spec.label,o.id].join(' ').toLowerCase().includes(needle)) continue;
        if (!groups.has(group)) {
          const section = make('section');
          section.append(make('h3',group));
          groups.set(group,section);
          list.append(section);
        }
        groups.get(group)!.append(control(o.id,key,spec));
      }
    }
    if (!list.childElementCount) list.append(make('p','No matching settings.'));
    summary();
  }
  function refresh() { render(); send('restore',{edits:settings()}); }
  get('title').textContent = document.title = source.title;
  if (source.brief?.pitch) get('pitch').textContent = source.brief.pitch;
  get('undo').onclick = () => { if (cursor) { cursor--; refresh(); } };
  get('redo').onclick = () => { if (cursor+1 < history.length) { cursor++; refresh(); } };
  search.oninput = render;
  download.onclick = () => {
    const result = studioPatch(source,history[cursor]);
    const link = make('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(result)], {type:'application/json'}));
    link.download = 'studio.edits.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),10000);
    note('Open Tweaks → Desktop → Review desktop edits in the original phone project.');
  };
  get('mode').onclick = () => {
    editing = !editing;
    send('mode',{mode:editing?'edit':'play'});
    get('mode').textContent = editing ? 'Play' : 'Freeze';
    if (!editing) frame.focus();
  };
  get('restart').onclick = () => { send('restart'); send('restore',{edits:settings()}); frame.focus(); };
  get('audio').onclick = () => {
    muted = !muted;
    send('mute',{muted});
    get('audio').textContent = muted ? 'Sound off' : 'Sound on';
    frame.focus();
  };
  get('launch').hidden = !source.playable;
  if (!source.playable) get('intro').textContent = 'Settings copy · Export a playable copy to see changes in motion.';
  get('launch').onclick = () => {
    get('splash').hidden = true;
    frame.hidden = false;
    frame.src = 'game/';
    note('Opening a private preview…');
  };
  window.addEventListener('message', e => {
    if (e.source !== frame.contentWindow || e.origin !== 'null') return;
    if (e.data?.studio === 'ready' && !ready) {
      ready = true;
      get('tools').hidden = false;
      send('restore',{edits:settings()});
      note('Preview only. Your phone keeps its saved progress.');
      frame.focus();
    }
    if (e.data?.studio === 'failed') note('A setting could not be previewed. Check the original build.');
  });
  render();
}
