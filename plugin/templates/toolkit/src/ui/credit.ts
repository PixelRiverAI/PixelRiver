// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The PixelRiver credit. The PixelRiver License asks every public release to show this badge, with these words and unaltered,
// on the game's credits page, never on its title screen. Put it last on the page the game makes for its credits:
// creditBadge(el, 'dark') on a dark ground, 'light' on a light one. pixelriver ship-check looks for it in the build.

const BADGE = { dark: 'pixelriver/made-with-pixelriver-dark@2x.png', light: 'pixelriver/made-with-pixelriver-light@2x.png' };

export function creditBadge(el: HTMLElement, ground: 'dark' | 'light'): void {
  const link = Object.assign(document.createElement('a'), { href: 'https://pixelriver.ai', target: '_blank', rel: 'noopener' });
  // it opens a page of its own and changes nothing in the game: an input recording goes on past it
  link.dataset.replay = 'none';
  // the link is as large as the badge, so a tap, and the ring of the focus, find all of it
  Object.assign(link.style, { display: 'inline-block', lineHeight: '0' });
  link.append(Object.assign(document.createElement('img'), { src: BADGE[ground], alt: 'Made with PixelRiver', width: 256, height: 48 }));
  el.append(link);
}
