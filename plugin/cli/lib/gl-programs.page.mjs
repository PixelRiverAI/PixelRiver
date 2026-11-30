// The GL probe's page code, a function whose text ships into the page: page-watch.mts passes shaderInfo.toString() to
// glProbe as its argument (GL_PROBE_SCRIPT, an init script). Node strips a .mts file's types by blanking them with
// spaces, so a typed function would ship the gaps: it stays JavaScript, typed by gl-programs.page.d.mts beside it and
// checked by tsconfig.page.json as page code. Its text is the one gl-programs.mts shipped before it moved here, byte
// for byte; gl-programs.mts imports it and re-exports it.

/**
 * What a program's two sources say. Light counts are the sizes of three.js's light uniform arrays
 * (`uniform PointLight pointLights[ 11 ];`, what replaceLightNums writes); type and name are three's
 * `#define SHADER_TYPE` / `#define SHADER_NAME`; the variant key is the type, the name and the sorted defines of both
 * sources (three's program parameters: DOUBLE_SIDED, USE_COLOR, USE_SKINNING…), which do not change with the light
 * count, so a program linked again for a new light count has the key it had. A source with none of that (another
 * engine, raw WebGL) is keyed by its fragment source with the numbers in `[ ]` blanked. Self-contained (no imports, no
 * outer names): page-watch stringifies it into the GL probe.
 * @param vs vertex source
 * @param fs fragment source
 *   `lights` [point, spot, directional, hemisphere, rect-area] (null when the fragment declares none); `flags` the
 *   defines that tell variants of one material apart in a report; `src` a hash of the code with the light-count parts
 *   taken out (two programs that share a key, one with onBeforeCompile code, differ in it)
 */
export const shaderInfo = function shaderInfo(vs, fs) {
  const v = typeof vs === 'string' ? vs : '';
  const f = typeof fs === 'string' ? fs : '';
  const pick = (re) => {
    const m = re.exec(v) || re.exec(f);
    return m ? m[1].trim().slice(0, 120) : '';
  };
  const size = (name) => {
    const m = new RegExp(`\\b${name}\\s*\\[\\s*(\\d+)\\s*\\]`).exec(f);
    return m ? Number(m[1]) : null;
  };
  const lights = ['pointLights', 'spotLights', 'directionalLights', 'hemisphereLights', 'rectAreaLights'].map(size);
  const shadows = ['pointShadowMap', 'spotShadowMap', 'directionalShadowMap'].map(size);
  const declared = lights.some((n) => n !== null);
  const counts = lights.map((n) => n ?? 0);
  // [ \t], not \s: an empty name ("#define SHADER_NAME " then a newline) must not read the next line
  const type = pick(/#define[ \t]+SHADER_TYPE[ \t]*([^\n]*)/);
  const name = pick(/#define[ \t]+SHADER_NAME[ \t]*([^\n]*)/);
  // the variant's defines: not those of unrolled light loops (three's lights_fragment_begin writes
  // `#define SPOT_LIGHT_MAP_INDEX <i>` once per spot light): a name defined twice in a source, or an *_INDEX
  const defines = new Set();
  const re = /^[ \t]*#define[ \t]+([A-Za-z_]\w*)([^\n]*)$/gm;
  for (const src of [v, f]) {
    re.lastIndex = 0;
    const found = [];
    let m;
    while ((m = re.exec(src))) found.push([m[1], m[2].trim()]);
    const times = new Map();
    for (const [n] of found) times.set(n, (times.get(n) || 0) + 1);
    for (const [n, val] of found) {
      if (n === 'SHADER_TYPE' || n === 'SHADER_NAME' || /_INDEX$/.test(n) || times.get(n) > 1) continue;
      defines.add(`${n}${val ? ` ${val}` : ''}`);
    }
  }
  const djb = (s) => {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h;
  };
  const hash = (s) => djb(s).toString(36);
  const base = type || name || defines.size ? `${type}|${name}|${[...defines].sort().join(';')}` : `src|${f.replace(/\[\s*\d+\s*\]/g, '[]')}`;
  // the code itself, with what a light count changes taken out (array sizes; numbers on preprocessor and loop lines;
  // the unrolled light loops collapse into one copy, since the set of distinct lines is what is hashed): two programs of
  // one variant key with different code (onBeforeCompile) are told apart, one program at another light count is not
  // (checked on three r186 and r187 programs: 11/10, 10/9, 8/8 and 10/9 with one shadow fewer hash the same; a light type
  // going from or to none changes it)
  const code = (src) => {
    const set = new Set();
    for (let l of src.split(/\r?\n/)) {
      l = l.trim();
      if (!l) continue;
      if (l.indexOf('[') >= 0) l = l.replace(/\[\s*\d+\s*\]/g, '[]');
      if (l.charCodeAt(0) === 35 || l.startsWith('for')) l = l.replace(/\d+/g, '#');
      set.add(l);
    }
    let sum = 0;
    let mix = 0;
    for (const l of set) {
      const n = djb(l);
      sum = (sum + n) >>> 0;
      mix = (mix ^ Math.imul(n, 2654435761)) >>> 0;
    }
    return `${sum.toString(36)}${mix.toString(36)}`;
  };
  const NOTABLE = ['DOUBLE_SIDED', 'FLIP_SIDED', 'USE_COLOR', 'USE_INSTANCING', 'USE_SKINNING', 'USE_MORPHTARGETS', 'FLAT_SHADED', 'USE_TRANSMISSION', 'USE_ALPHATEST', 'DEPTH_PACKING'];
  const flags = NOTABLE.filter((d) => [...defines].some((x) => x === d || x.startsWith(`${d} `)));
  return {
    type,
    name,
    key: `${type || '?'}:${hash(base)}`,
    src: `${code(v)}.${code(f)}`,
    lights: declared ? counts : null,
    shadows: shadows.some((n) => n !== null) ? shadows.map((n) => n ?? 0) : null,
    lit: counts.some((n) => n > 0),
    flags,
    fs: f.length,
    vs: v.length,
  };
};
