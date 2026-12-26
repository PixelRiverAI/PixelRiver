// The search of an offline feed preview. Everything it finds is already on the page, so it only hides the rest.

// Answers for one text whether every typed word is in it: as typed, also in the middle of a word, or as the singular
// or plural of a whole word. "ie" and "y" count as one ending, so that zombie, zombies, firefly and fireflies all work.
export function searchText(text) {
  const plain = said => said.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
  const stem = word => word.replace(/(ch|sh|ss|x|z)es$/, '$1').replace(/(..[^s])s$/, '$1').replace(/(?:ie|y)$/, 'i');
  const all = plain(text), stems = new Set(all.split(/[^\p{L}\p{N}]+/u).map(stem));
  return typed => plain(typed).split(/\s+/).filter(Boolean).every(word => all.includes(word) || stems.has(stem(word)));
}

export function feedSearch(searchText) {
  const field = document.querySelector('#find'), found = document.querySelector('#found');
  if (!(field instanceof HTMLInputElement) || !found) return;
  // textContent would join the last word of one line to the first of the next.
  const textOf = node => [...node.childNodes].map(child => child instanceof Text ? child.data : textOf(child)).join(' ');
  const cards = [...document.querySelectorAll('article')].map(card => {
    const details = card.querySelector('details.pack');
    return { card, fits: searchText(textOf(card) + ' ' + (card.dataset.find ?? '')), details,
      tiles: [...document.querySelectorAll('.tiles a')].filter(tile => tile.getAttribute('href') === '#' + card.id),
      assets: [...details?.querySelectorAll('p') ?? []].map(asset => ({ asset, fits: searchText(textOf(asset)) })) };
  });
  const search = () => {
    const typed = field.value;
    let count = 0;
    for (const { card, fits, tiles, details, assets } of cards) {
      const hit = fits(typed);
      if (hit) count++;
      for (const node of [card, ...tiles]) node.toggleAttribute('hidden', !hit);
      if (!(details instanceof HTMLDetailsElement)) continue;
      const own = assets.filter(({ fits }) => fits(typed));
      for (const row of assets) row.asset.hidden = own.length > 0 && !own.includes(row);
      details.open = !!typed.trim() && own.length > 0;
    }
    for (const row of document.querySelectorAll('.collection'))
      if (row instanceof HTMLElement) row.hidden = !row.querySelector('.tiles a:not([hidden])');
    found.textContent = typed.trim() ? count + ' of ' + cards.length : '';
  };
  field.addEventListener('input', search);
  // A browser may put back what was typed before a reload.
  search();
}
