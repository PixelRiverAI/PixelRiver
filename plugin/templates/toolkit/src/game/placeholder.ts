// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// PLACEHOLDER: a line of plain text for every screen the game has not designed yet, so the empty project can be started,
// paused, ended and restarted on every device. It is not a design and no start for one. A line goes by itself once the
// game has its own data-screen, data-show or menu.over() for that screen; delete this file (and its call in main.ts)
// with the last one. pixelriver ship-check reports it while it is there.

const LINES = `
<section data-screen="title" data-action="play"><mark>restyle me: no title yet. Enter, A or a tap: play</mark></section>
<p data-show="play" style="line-height:4"><mark>restyle me: placeholder game</mark>
  <mark style="padding:1em" data-touch="stick">drag</mark>
  <mark style="padding:1em" data-touch="action">press</mark>
  <mark style="padding:1em" data-action="pause">pause</mark></p>
<section data-screen="pause" data-action="resume"><mark>restyle me: no pause yet. Enter, A or a tap: go on. R or Y: again</mark></section>
<section data-screen="gameover" data-action="restart"><mark>restyle me: lost, no end yet. Enter, A or a tap: again</mark></section>
<section data-screen="victory" data-action="restart"><mark>restyle me: won, no end yet. Enter, A or a tap: again</mark></section>
<p data-rotate hidden><mark>restyle me: turn the phone</mark></p>`;

export function placeholders(ui: HTMLElement): void {
  const lines = document.createElement('template');
  lines.innerHTML = LINES;
  for (const el of lines.content.querySelectorAll<HTMLElement>('[data-screen], [data-show], [data-rotate]')) {
    const screen = el.dataset.screen ?? el.dataset.show;
    if (!ui.querySelector(screen ? `[data-screen="${screen}"], [data-show~="${screen}"]` : '[data-rotate]')) ui.append(el);
  }
}
