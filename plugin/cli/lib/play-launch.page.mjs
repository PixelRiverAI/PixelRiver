// The browser code of the tab that waits for Play (./play-launch.mts writes its text into the page). It stays JavaScript
// so the text that ships is the text written here; play-launch.page.d.mts declares its type.

/**
 * Ask Home until the window's address is there, then go to it; say so when Play did not open. In a tab beside Home the
 * way back is to close it. A browser without tabs (an app's browser pane) opens this page in Home's place: no Home tab
 * opened it, and it leads back to Home instead.
 */
export const playWait = function playWait(id) {
  'use strict';
  const ASK_MS = 400;
  // the press can reach Home after this page's first question; a Home that says nothing this long is gone
  const SILENT_MS = 10_000;
  let heard = performance.now();
  const el = (name) => document.getElementById(name);
  const back = el('wait-back');
  back.hidden = Boolean(window.opener);
  back.addEventListener('click', (ev) => {
    ev.preventDefault();
    location.replace('./');
  });
  function failed(why) {
    el('wait-title').closest('section').classList.add('is-off');
    document.title = 'Play did not open';
    el('wait-title').textContent = 'Play did not open';
    el('wait-say').textContent = why || 'Press Play again in Studio, or tell your agent: let me play.';
    // Home's tab may have closed while this one waited
    const alone = !window.opener;
    back.hidden = !alone;
    back.classList.toggle('btn-primary', alone);
    el('wait-close').hidden = alone;
    el('wait-close').addEventListener('click', () => window.close());
  }
  async function ask() {
    let got = null;
    try {
      const res = await fetch('api/launch?id=' + id, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
      got = res.ok ? await res.json() : null;
    } catch {
      got = null;
    }
    // replace (the way back to Home too): Back leads to no waiting page
    if (got?.state === 'ready') return location.replace(got.url);
    if (got?.state === 'failed') return failed(got.error);
    if (got?.state === 'opening') heard = performance.now();
    if (performance.now() - heard > SILENT_MS) return failed('');
    setTimeout(ask, ASK_MS);
  }
  ask();
};
