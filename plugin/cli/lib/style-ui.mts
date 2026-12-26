/** What an interface in a style can be made of. The title, icon, readouts and layout illustrate another game. */
export type StyleUI = {
  name: string; direction: string; type: string;
  title: string; frame: string; motif: string; layout: string; plate: string; ink: string; accent: string; signal: string;
};

/** One self-contained picture for Studio and the Style Browser, generated on demand: the style's lettering, mark and
 * colours beside a frame of play. It shows no menu: a game's menus are its own. */
export function styleUiSheet(ui: StyleUI): string {
  const esc = (s: string | number) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
  const colour = (s: string) => /^#[\da-f]{6}$/i.test(s) ? s : '#000000';
  const [base, ink, a, b] = [ui.plate, ui.ink, ui.accent, ui.signal].map(colour);
  const { frame: f, motif, layout } = ui;
  const bits = ['bit', 'console', 'crt'].includes(f);
  const sharp = ['slap', 'edge', 'cutout'].includes(f);
  const soft = ['gummy', 'wood', 'stitch'].includes(f);
  const metal = ['iron', 'relic', 'lacquer', 'slate'].includes(f);
  const book = ['wash', 'scroll', 'etched'].includes(f);
  const tech = ['tactical', 'window', 'glow'].includes(f);
  const sans = 'Arial, sans-serif';
  const serif = 'Georgia, serif';
  const mono = 'Consolas, monospace';
  const face = (metal && f !== 'iron') || book ? serif : bits || tech ? mono : sans;
  const id = 'plate-' + String(ui.title).replace(/[^A-Za-z0-9]/g, '');
  const many = (n: number, fn: (j: number) => string) => Array.from({ length: n }, (_, j) => fn(j)).join('');
  const group = (x: number, y: number, s: string, extra = '') => `<g transform="translate(${x} ${y})${extra}">${s}</g>`;
  const r = (x: number, y: number, w: number, h: number, fill: string, radius = 0, opacity = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="${radius}" opacity="${opacity}"/>`;
  const c = (x: number, y: number, radius: number, fill: string, opacity = 1) => `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}" opacity="${opacity}"/>`;
  const p = (d: string, fill: string, opacity = 1) => `<path d="${d}" fill="${fill}" opacity="${opacity}"/>`;
  const line = (d: string, stroke = ink, w = 2, opacity = 1, extra = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" opacity="${opacity}" ${extra}/>`;
  const ring = (x: number, y: number, radius: number, stroke: string, w: number, opacity = 1) => `<circle cx="${x}" cy="${y}" r="${radius}" fill="none" stroke="${stroke}" stroke-width="${w}" opacity="${opacity}"/>`;
  const text = (x: number, y: number, s: string | number, size: number, fill = ink, font = face, weight = 700, spacing = 0, anchor = 'middle') =>
    `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" text-anchor="${anchor}" font-family="${font}">${esc(s)}</text>`;
  // The seven rows of each capital are five bits wide. This keeps pixel titles on their own grid across hosts.
  const letters: Record<string, number[]> = {
    A:[14,17,17,31,17,17,17], B:[30,17,17,30,17,17,30], C:[15,16,16,16,16,16,15], D:[30,17,17,17,17,17,30],
    E:[31,16,16,30,16,16,31], F:[31,16,16,30,16,16,16], G:[15,16,16,23,17,17,15], H:[17,17,17,31,17,17,17],
    I:[31,4,4,4,4,4,31], J:[7,2,2,2,2,18,12], K:[17,18,20,24,20,18,17], L:[16,16,16,16,16,16,31],
    M:[17,27,21,21,17,17,17], N:[17,25,21,19,17,17,17], O:[14,17,17,17,17,17,14], P:[30,17,17,30,16,16,16],
    Q:[14,17,17,17,21,18,13], R:[30,17,17,30,20,18,17], S:[15,16,16,14,1,1,30], T:[31,4,4,4,4,4,4],
    U:[17,17,17,17,17,17,14], V:[17,17,17,17,17,10,4], W:[17,17,17,21,21,21,10], X:[17,17,10,4,10,17,17],
    Y:[17,17,10,4,4,4,4], Z:[31,1,2,4,8,16,31],
  };
  const bitmap = (s: string, size: number, fill: string) => {
    const start = -Math.round((s.length * 6 - 1) * size / 2);
    return p(many(s.length, (j) => many(7, (y) => many(5, (x) => letters[s[j]]?.[y] & (16 >> x)
      ? `M${start + (j * 6 + x) * size} ${(y - 7) * size}h${size}v${size}h-${size}z` : ''))), fill);
  };
  // All motifs share a 32-unit square. Compound paths cut out the counter of a glyph at any plate colour.
  const marks: Record<string, string> = {
    heart: bits ? 'M2 8H6V4H14V8H18V4H26V8H30V18H26V22H22V26H18V30H14V26H10V22H6V18H2Z' : 'M16 29C-14 9 10-4 16 10C22-4 46 9 16 29Z',
    star:'M16 1L20 11 31 12 23 19 25 30 16 24 7 30 9 19 1 12 12 11Z',
    bolt:'M16 1H27L19 13H27L7 32 12 19H5Z',
    leaf:'M3 23Q1 4 29 3Q29 30 10 27L25 9 5 30 2 28 7 21Z',
    shell:'M2 12Q16-6 30 12L24 27H8ZM7 11L12 23 10 10ZM15 7L16 23 18 7ZM22 10L20 23 25 11Z',
    flame:'M14 1Q24 7 23 15L26 10C37 27 19 31 16 31C2 31 1 16 9 10L11 16Q16 10 14 1ZM16 17Q8 28 16 29Q24 29 16 17Z',
    jar:'M7 2H25V7H7ZM8 9H24L28 14V26L24 30H8L4 26V14ZM16 12L10 20 16 26 22 20Z',
    letter:'M2 6H30V26H2ZM4 9L16 20 28 9V6L16 16 4 6Z',
    shield:'M16 1L29 6V16Q28 25 16 31Q4 25 3 16V6ZM16 6V26Q24 21 24 16V9Z',
    eye:'M1 16Q16-5 31 16Q16 37 1 16ZM9 16A7 7 0 1 0 23 16A7 7 0 1 0 9 16M13 16A3 3 0 1 0 19 16A3 3 0 1 0 13 16',
    gem:'M16 1L29 16 16 31 3 16ZM16 7L8 16H16V25L24 16H16Z',
    gear:'M12 1H20V5L24 7 27 5 31 12 27 15V18L31 20 27 27 23 25 20 27V31H12V27L9 25 5 27 1 20 5 18V14L1 12 5 5 9 7 12 5ZM10 16A6 6 0 1 0 22 16A6 6 0 1 0 10 16',
    moon:'M19 2A14 14 0 1 0 30 21A12 12 0 0 1 19 2Z',
    key:'M4 12A10 10 0 1 1 21 19L30 27 26 31 23 28 20 31 16 27 19 24 15 21Q4 23 4 12ZM9 12A5 5 0 1 0 19 12A5 5 0 1 0 9 12',
    flower:'M16 7C22-6 34 8 23 12C38 12 31 30 21 22C28 36 5 36 11 22C1 30-6 12 9 12C-2 8 10-6 16 7ZM12 16A4 4 0 1 0 20 16A4 4 0 1 0 12 16',
    drop:'M16 1C15 4 5 14 5 20A11 11 0 0 0 27 20C27 14 17 4 16 1ZM10 16Q7 25 15 26L14 23Q11 22 12 16Z',
    sun:'M16 0L20 6 27 5 26 12 32 16 26 20 27 27 20 26 16 32 12 26 5 27 6 20 0 16 6 12 5 5 12 6ZM10 16A6 6 0 1 0 22 16A6 6 0 1 0 10 16',
    feather:'M3 31L1 29 9 21Q5 3 30 1L27 13 21 15 25 16Q21 24 13 23L23 9Z',
    clock:'M2 16A14 14 0 1 1 30 16A14 14 0 1 1 2 16ZM6 16A10 10 0 1 0 26 16A10 10 0 1 0 6 16ZM14 8H17V15L23 18 21 21 14 17Z',
    pin:'M16 31Q4 20 4 13A12 12 0 1 1 28 13Q28 20 16 31ZM11 13A5 5 0 1 0 21 13A5 5 0 1 0 11 13',
    cube:'M16 1L30 8V24L16 31 2 24V8ZM5 10L15 15V27L5 22ZM17 15L27 10V22L17 27Z',
    sword:'M29 2L27 11 14 22 18 26 15 29 10 24 4 30 1 27 7 21 2 16 5 13 9 17 20 4Z',
    wing:'M1 5L31 11 19 15H6ZM8 17H22L14 21H11ZM11 23H18L15 28Z',
    parcel:'M2 10H14V15H2ZM18 10H30V15H18ZM4 17H14V29H4ZM18 17H28V29H18ZM16 8C-3 9 7-7 16 5C25-7 35 9 16 8Z',
    mask:'M2 7Q16 1 30 7Q30 26 16 30Q2 26 2 7ZM6 11L14 15Q7 20 6 11ZM26 11L18 15Q25 20 26 11ZM10 21Q16 29 22 21Z',
    seed:'M16 30Q-2 11 16 2Q34 11 16 30ZM16 7L14 16 16 24 18 16Z',
    crown:'M2 6L10 14 16 3 22 14 30 6 27 23H5ZM5 25H27V29H5Z',
    note:'M11 5L28 2V21A6 5 0 1 1 24 16V10L14 12V24A6 5 0 1 1 11 20Z',
    beacon:'M14 4H18V12L26 30H6L14 12ZM16 17L13 25H19ZM8 1L11 4Q5 8 11 12L8 15Q-1 8 8 1ZM24 1L21 4Q27 8 21 12L24 15Q33 8 24 1Z',
    compass:'M25 1L20 19 7 31 12 12ZM16 14L11 24 19 17Z',
    fish:'M1 7L8 13Q20 0 31 16Q20 32 8 19L1 25ZM20 14A2 2 0 1 0 24 14A2 2 0 1 0 20 14',
    book:'M1 5Q7 2 15 7V28Q7 23 1 26ZM31 5Q25 2 17 7V28Q25 23 31 26Z',
    ticket:'M2 6H30V12Q23 16 30 20V26H2V20Q9 16 2 12ZM19 8H21V12H19ZM19 14H21V18H19ZM19 20H21V24H19Z',
    skull:'M3 14A13 12 0 1 1 29 14L27 22 23 23V29H19V25H17V29H15V25H13V29H9V23L5 22ZM7 15A4 4 0 1 0 15 15A4 4 0 1 0 7 15ZM17 15A4 4 0 1 0 25 15A4 4 0 1 0 17 15',
  };
  const icon = (kind: string, x: number, y: number, size: number, fill: string, opacity = 1) =>
    group(x, y, `<path d="${Object.hasOwn(marks, kind) ? marks[kind] : marks.gem}" fill="${fill}" fill-rule="evenodd" opacity="${opacity}"/>`, ` scale(${size / 32}) translate(-16 -16)`);
  // Each material changes the contour, face and focus treatment, including the corners of small slots.
  const panel = (x: number, y: number, w: number, h: number, on = false) => {
    const face = on ? a : base;
    const edge = on ? base : a;
    const d = f === 'bit' ? `M8 0H${w - 8}V4H${w - 4}V8H${w}V${h - 8}H${w - 4}V${h - 4}H${w - 8}V${h}H8V${h - 4}H4V${h - 8}H0V8H4V4H8Z`
      : f === 'edge' ? `M16 0H${w}L${w - 16} ${h}H0Z`
      : f === 'slap' ? `M0 4L${w - 8} 0 ${w} ${h - 3} 7 ${h}Z`
      : f === 'cutout' || f === 'wash' ? `M0 8L${w*.32} 3 ${w*.54} 5 ${w - 4} 1 ${w} ${h - 6} ${w*.6} ${h} 4 ${h - 3}Z`
      : f === 'relic' || f === 'scroll' ? `M14 0H${w - 14}Q${w - 14} 14 ${w} 14V${h - 14}Q${w - 14} ${h - 14} ${w - 14} ${h}H14Q14 ${h - 14} 0 ${h - 14}V14Q14 14 14 0Z`
      : f === 'console' || metal || tech && f !== 'window' ? `M10 0H${w - 10}L${w} 10V${h - 10}L${w - 10} ${h}H10L0 ${h - 10}V10Z`
      : `M0 0H${w}V${h}H0Z`;
    const rr = soft ? f === 'gummy' ? Math.min(28, h/2) : 16 : 0;
    const shape = (fill: string, alpha = 1) => rr ? r(0, 0, w, h, fill, rr, alpha) : p(d, fill, alpha);
    const rule = (stroke: string, width: number, dash = '') => rr ?
      `<rect width="${w}" height="${h}" fill="none" stroke="${stroke}" stroke-width="${width}" rx="${rr}" ${dash}/>` : line(d, stroke, width, 1, dash);
    const edgeIn = (inset: number, s: string) => group(inset, inset, s, ` scale(${1-2*inset/w} ${1-2*inset/h})`);
    let detail = '';
    if (f === 'bit' || f === 'crt' || book || metal) detail += edgeIn(5, rule(edge, f === 'bit' ? 2 : 1));
    if (f === 'stitch') detail += edgeIn(6, rule(edge, 2, 'stroke-dasharray="7 4"'));
    if (f === 'iron' || f === 'wood') detail += many(4, (i) => c(i%2 ? w - 11 : 11, i>1 ? h - 11 : 11, 3, edge));
    if (f === 'lacquer' || f === 'relic' || f === 'slate') detail += icon('gem', w/2, 0, 14, a);
    if (f === 'window') detail += line(`M0 ${h}V0H${w}`, '#ffffff', 5, .85) + line(`M0 ${h}H${w}V0`, '#141927', 5, .7);
    if (f === 'gummy') detail += line(`M16 12Q20 6 30 7H${w*.64}`, '#fff', 5, .5, 'stroke-linecap="round"');
    if (f === 'tactical') detail += line(`M0 15V0H20M${w - 20} ${h}H${w}V${h - 15}`, edge, 5);
    if (f === 'console') detail += r(11, 3, w - 22, 3, ink, 0, .6);
    if (f === 'etched') detail += many(Math.floor(w/8)-2, (i) => line(`M${9+i*8} 0l-4 5`, edge, 1));
    const cast = sharp || soft || f === 'console';
    return group(x, y, (cast ? group(4, 5, shape('#070919', .7)) : '') + shape(face)
      + (soft || metal ? shape(`url(#${id}-rim)`, .38) : '')
      + (f === 'glow' ? `<g opacity=".17">${rule(a, 9)}</g>` : '')
      + (f === 'quiet' ? line(`M0 ${h}H${w}`, a, 2) : rule(on && f !== 'window' ? a : edge, sharp || soft ? 4 : 2))
      + detail);
  };
  const ticks = (x: number, y: number, w: number, h: number, count: number, lit: number, paint: string) => {
    const step = w/count;
    return many(count, (i) => r(x+i*step, y, step-3, h, i < lit ? paint : ink, soft ? 5 : 0, i < lit ? 1 : .19));
  };
  const dial = (x: number, y: number, radius: number, which: string) => group(x, y,
    c(0, 0, radius+4, base) + ring(0, 0, radius, ink, 2, .45)
    + many(24, (j) => group(0, 0, r(-1, -radius+3, j%6 ? 2 : 4, j%6 ? 5 : 10, a), ` rotate(${j*15})`))
    + (which === 'compass' ? icon('compass', 0, 0, radius*1.49, b)
      : which === 'clock' ? line('M-16 8L0 0V-22', a, 4) + c(0, 0, 4, b)
      : which === 'dial' ? line('M-21 14L24 -18', b, 5) + c(0, 0, 5, ink)
      : `<circle r="${radius-12}" fill="none" stroke="${a}" stroke-width="6" stroke-dasharray="${(radius-12)*4.4} 999" transform="rotate(-90)"/>`
        + (which === 'speed' ? text(0, 10, '212', 28, ink, sans, 900) : icon(motif, 0, 0, radius*.95, b))));
  // A small illustration behind play. Marks stay at the edge, away from the player's route.
  const landscape = (w: number, h: number) => {
    const stars = many(20, (j) => r((j*137+11)%(w - 6), (j*j*11+29)%120, 3, 3, ink, 1, .45));
    if (bits) {
      const ridge = (k: number, colour: string, opacity: number) => p('M0 ' + h + many(40, (j) => `V${h - 12*Math.round(k+2*Math.sin(j*.35)+Math.cos(j*.79))}h12`) + 'Z', colour, opacity);
      return stars + r(205, 62, 60, 36, a, 0, .5) + r(217, 50, 36, 60, a, 0, .5)
        + ridge(7, a, .25) + ridge(5, ink, .21) + ridge(3, base, 1);
    }
    if (f === 'grid') return line('M-20 264L250 64H520M42 299L277 112H480M0 124H58L211 280', ink, 22, .18)
      + many(4, (j) => c(18+j*66, 236-j*49, 10, a)) + glyph(340, 112, 84);
    if (layout === 'clock' && f === 'etched') return many(7, (j) => line(`M0 ${j*44}H480`, ink, 2, .1))
      + group(243, 165, r(-69, -76, 138, 152, a, 2, .2) + glyph(0, 0, 65), ' rotate(14)');
    if (f === 'tactical' && layout === 'clock') return line('M0 0L480 270M0 270L480 0', ink, 2, .2)
      + r(150, 87, 180, 100, base) + r(181, 106, 117, 81, ink, 0, .13)
      + many(6, (j) => r(55*j+100, 187+j*13, 224-j*38, 3, b, 0, .14));
    if (f === 'tactical' || f === 'window') {
      return many(8, (j) => line(`M${60*j} 0V270M0 ${60*j}H480`, ink, 1, .17))
        + many(8, (j) => ring(231, 194, 26+j*14, a, 1, .3)) + p('M143 233L234 94 252 205Z', a, .45)
        + c(228, 160, 6, b) + c(162, 194, 5, b) + line('M32 219V240H56M426 240H448V219', ink, 3, .7);
    }
    if (f === 'glow' || f === 'edge') {
      return c(240, 110, 68, a, .28) + many(7, (j) => r(165, 92+j*9, 152, j+1, base, 0, .8))
        + many(18, (j) => r(j*27, 90+(j*19)%40, 19, 70, ink, 0, .19))
        + r(0, 139, w, h - 139, base) + line('M0 139H480', a, 2, .75)
        + many(17, (j) => line(`M${192+6*j} 139L${-520+95*j} ${h}`, a, 1, .43))
        + many(6, (j) => line(`M0 ${145+j*j*4}H480`, a, 1, .43));
    }
    return stars + c(347, 91, 48, a, .4) + c(347, 91, 68, a, .13)
      + p('M0 101L55 73 97 109 134 81 185 135 259 76 293 112 358 91 397 116 480 63V270H0Z', ink, .22)
      + p('M0 168Q100 55 241 163Q368 79 480 133V270H0Z', a, .22)
      + p('M0 152Q81 119 215 182Q384 114 480 181V270H0Z', base, .82)
      + p('M0 231Q114 170 195 215Q304 170 480 190V270H0Z', base)
      + many(14, (j) => group((j*83)%480, 180-(j*13)%30, p('M0-46L-13-17H-9L-22 8H-15L-27 25H-4V40H4V25H27L15 8H22L9-17H13Z', base, .78)));
  };
  const glyph = (x: number, y: number, size = 38, colour = a) => icon(motif, x, y, size, colour);
  const digits = (x: number, y: number, value: string | number, size = 31) => text(x, y, value, size, ink, mono);
  const portrait = (j: number) => {
    const hair = [a, b, ink][j];
    const head = [
      'M-16 8V-11H-20V-16H-9V-21H9V-16H18V-4H6V-8H1V-4H-7V2H-11V8Z',
      'M-20 10L-14-17H-5L0-22L5-17H12L19 10H12V-4L0-11L-12-4V10Z',
      'M-18-6V-20L-8-14L0-20L8-14L18-20V-6H13V-1H-13V-6Z',
    ];
    return group(35, 34, r(-12, -10, 24, 22, ink) + r(-8, 12, 16, 3, ink) + p(head[j], hair)
      + r(-7, 1, 4, 6, base) + r(4, 1, 4, 6, base) + r(-16, 17, 32, 5, hair));
  };
  const instrument = () => {
    const items = [motif, ...['bolt', 'letter', 'key', 'gem', 'shield'].filter((m) => m !== motif)];
    const pips = (kind: string, count: number, paint = a) =>
      many(count, (j) => icon(kind, 44 + j*42, 41, 36, paint, j === 2 && kind === 'star' ? .28 : 1));
    const spare = (kind: string, value: string) => icon(kind, 354, 42, 39, a) + digits(416, 53, value);
    switch (layout) {
      case 'bare': return '';
      case 'reticle': return c(240, 127, 6, a) + ring(240, 127, 14, a, 2);
      case 'pips':
        if (motif === 'flame') return pips('heart', 3, b) + glyph(185, 41, 43);
        if (motif === 'star') return pips('star', 3);
        if (motif === 'shell' || (motif === 'letter' && f === 'bit') || motif === 'ticket') return pips('heart', 3, b) + spare(motif, '12');
        if (motif === 'heart' && f === 'stitch') return pips('heart', 3) + spare('seed', '25');
        if (motif === 'heart' && f === 'cutout') return pips('heart', 3) + spare('star', '12');
        if (motif === 'cube') return pips('cube', 3, b) + spare('gem', '05');
        return pips(motif, 3, b) + digits(382, 52, '00420');
      case 'counter':
        if (f === 'gummy') return text(240, 97, '27', 78, ink, sans, 900);
        if (f === 'iron') return icon('heart', 50, 220, 48, b) + digits(111, 234, '74', 40) + group(0, 180, spare('bolt', '30'));
        return spare(motif, '07');
      case 'dots': {
        const n = motif === 'seed' ? 4 : motif === 'feather' || motif === 'leaf' ? 5 : 3;
        return many(n, (j) => icon(motif, 240 + (j - (n - 1)/2)*39, 42, 32, a, j < Math.ceil(n*.6) ? 1 : .27))
          + (motif === 'seed' ? r(166, 64, 140, 4, a) : '');
      }
      case 'bag': return panel(65, 172, 350, 72) + many(5, (j) =>
        (j === 0 ? r(93, 184, 50, 48, a, soft ? 16 : 3) : '') + icon(items[j], 118+61*j, 208, 36, j === 0 ? base : ink));
      case 'party': return many(3, (j) => group(30+j*144, 160, panel(0, 0, 130, 84)
        + portrait(j)
        + digits(85, 45, [42, 26, 39][j], 26) + ticks(14, 61, 105, 10, 8, [7, 4, 6][j], j===1 ? b : a)));
      case 'dialogue': return panel(24, 165, 432, 80) + panel(43, 132, 114, 43, true)
        + text(100, 162, 'Pip', 23, base) + text(54, 214, 'Shall we go?', 28, ink, face, 600, 0, 'start')
        + p('M388 201H414L401 217Z', a);
      case 'command':
        if (f === 'window') return panel(99, 62, 282, 153) + r(105, 68, 270, 32, a)
          + glyph(240, 128, 40) + panel(181, 158, 118, 38) + text(240, 185, 'OK', 23);
        if (motif === 'beacon') return panel(292, 22, 168, 140) + digits(376, 71, '0412') + digits(376, 105, '0388')
          + ticks(315, 121, 124, 15, 12, 7, a) + panel(24, 183, 432, 60) + text(49, 224, '> ▉', 26, a, mono, 700, 0, 'start');
        return panel(24, 23, 155, 125) + glyph(59, 61, 35, b) + digits(126, 71, '47')
        + ticks(41, 100, 123, 19, 7, 5, a) + panel(24, 183, 432, 60) + text(48, 222, '> LOOK ▉', 26, a, mono, 700, 0, 'start');
      case 'meters':
        if (motif === 'leaf') return pips('leaf', 4) + ticks(27, 67, 162, 10, 10, 7, b) + spare('gear', '31');
        if (f === 'crt') return r(24, 199, 94, 41, ink) + r(118, 211, 7, 17, ink) + r(29, 204, 84, 31, base)
          + ticks(33, 208, 80, 23, 3, 1, b);
        if (f === 'slate') return r(115, 209, 250, 7, ink, 0, .22) + r(115, 209, 196, 7, b)
          + r(115, 224, 139, 5, a) + icon('gem', 178, 226, 10, ink);
        if (f === 'grid') return many(3, (j) => group(33+44*j, 50, icon(['gem','eye',motif][j], 15, 4, 32, ink)
          + r(11, 30, 9, 120, ink, 0, .19) + r(11, 60+j*20, 9, 90-j*20, a)));
        return panel(24, 23, 264, 75) + glyph(65, 60, 42) + ticks(101, 44, 164, 14, 11, 8, a) + ticks(101, 67, 164, 9, 11, 6, b);
      case 'timer': return motif === 'skull' ? dial(387, 73, 49, 'gauge') + many(3, (j) => icon('ticket', 55 + j*58, 51, 42, ink))
        : panel(354, 23, 96, 201) + icon('flame', 402, 77, 48, a)
        + r(393, 102, 18, 53, ink) + r(377, 154, 50, 6, b) + digits(402, 200, '0:37', 26);
      case 'duel': return panel(26, 26, 174, 44) + panel(280, 26, 174, 44)
        + ticks(45, 41, 141, 13, 9, 7, a) + ticks(298, 41, 141, 13, 9, 5, b) + digits(240, 61, '57', 39)
        + glyph(46, 92, 25) + glyph(433, 92, 25, b);
      case 'needle': return panel(58, 191, 364, 47) + r(82, 213, 316, 4, ink) + r(180, 210, 121, 10, a)
        + p('M246 181H274L260 207Z', b) + digits(405, 62, '86');
      case 'line': return digits(98, 75, '64', 55) + r(30, 230, 420, 8, ink, 0, .3) + r(30, 230, 286, 8, a);
      case 'clock':
        if (f === 'tactical') return c(278, 44, 8, b) + digits(370, 54, '02:14:07', 29);
        if (f === 'window') return panel(9, 199, 462, 61) + digits(390, 240, '23:47')
          + many(4, (j) => icon(items[j], 54+j*50, 230, 37, a));
        return dial(73, 75, 49, layout) + spare('sun', '35') + (f === 'wood'
          ? panel(71, 186, 338, 65) + many(6, (j) => icon(items[j], 110+j*52, 218, 33, j ? ink : b)) : '');
      case 'speed': return dial(383, 176, 69, layout) + digits(72, 57, '2/8') + ticks(27, 216, 168, 16, 8, 6, a);
      case 'compass': return (f === 'quiet' ? '' : dial(397, 83, 57, layout))
        + group(f === 'quiet' ? 92 : 0, 0, many(17, (j) => r(34+j*15, 28, 3, j%4 ? 10 : 20, ink))
          + p('M140 58H168L154 44Z', b));
      case 'gauge':
        if (f === 'slate') return dial(71, 194, 47, layout);
        if (f === 'wood' || f === 'console') return dial(397, 79, 53, layout) + glyph(52, 45) + digits(110, 54, '17');
        return dial(80, 83, 55, layout) + spare(motif, '08');
      default: return dial(80, 83, 55, layout) + glyph(354, 48, 37, b) + digits(407, 60, '08', 33);
    }
  };
  const lettering = () => {
    const s = String(ui.title).toUpperCase();
    const size = Math.min(60, Math.floor(548 / s.length));
    const compact = bits ? Math.min(9, Math.floor(414 / (s.length*6 - 1))) : size;
    const word = (fill: string) => bits ? bitmap(s, compact, fill) : text(0, 0, s, size, fill, face, f === 'quiet' ? 600 : 900, f === 'quiet' ? 3 : -1);
    const cast = bits ? 4 : sharp ? 5 : 0;
    return icon(motif, 240, 122, 210, a, .16)
      + group(240, 138, (cast ? group(cast, cast, word(b)) : '') + word(ink), sharp ? ' rotate(-6) skewX(-10)' : '')
      + [base, ink, a, b].map((paint, j) => r(156 + j*44, 208, 36, 20, paint) + line(`M${156 + j*44} 208h36v20h-36Z`, ink, 1, .4)).join('');
  };
  const svg = (x: number, y: number, artwork: string) => `<svg x="${x}" y="${y}" width="480" height="270" viewBox="0 0 480 270" overflow="hidden">${artwork}</svg>`;
  const gradient = (suffix: string, first: string, last: string) => `<linearGradient id="${id}-${suffix}" x2="0" y2="1"><stop stop-color="${first}"/><stop offset="1" stop-color="${last}"/></linearGradient>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 270" width="100%" role="img" aria-label="${esc(ui.name)} · lettering, colours and a frame of play">`
    + `<defs>${gradient('rim', '#ffffff', '#000000')}${gradient('sky', base, b)}</defs>`
    + r(0, 0, 960, 270, base)
    + svg(0, 0, r(0, 0, 480, 270, `url(#${id}-sky)`, 0, .12) + lettering())
    + svg(480, 0, r(0, 0, 480, 270, `url(#${id}-sky)`, 0, .47) + landscape(480,270) + instrument())
    + line('M480 0V270', ink, 2, .17) + '</svg>';
}
