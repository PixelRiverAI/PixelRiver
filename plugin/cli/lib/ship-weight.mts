// The download weight of `pixelriver ship-check` (rule family weight-*): what the production build weighs on disk.
//   - weight-total: a warning above 15 MB in all; an error above 60 MB unless pixelriver/project.json ship.weight="<why>"
//     records why (then a warning that quotes it);
//   - weight-file (warning): one file above 2 MB;
//   - weight-audio (warning): a .wav, .aif or .aiff above 1 MB, or one that is music by its folder or name (the rule
//     `pixelriver audio levels` uses: audio-levels.mts classifyAudio);
//   - weight-image (warning): a PNG, JPEG or WebP above 1024 px on a side in a game whose on-screen sizes on
//     art/direction.md are all under 256 px. A sheet, an atlas, a tileset or a full-screen picture (by its name, or a
//     data file beside it) is left out; the pixel size is read from the file's header;
//   - weight-fonts (warning): more than 2 font families or 4 font faces (.woff2, .woff, .ttf, .otf; one face shipped in
//     two formats is one download and counts once).
// Sizes are bytes on disk in MB of 1,000,000 bytes: the upper bound of what a player downloads. Links are not followed.
// Source maps (*.map) are not downloaded by players: they are left out of the total, the bands and weight-file, and the
// weight line shows them apart ("source maps 14.3 MB, not downloaded").
// The bands are starting values (pixelriver-verify references/playtest.md §10).
// Idea adapted from tasteskill (MIT) by Leonxlnx.
import { closeSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { classifyAudio } from './audio-levels.mts';
import { count } from './output.mts';

export const WEIGHT_BANDS = Object.freeze({ totalWarn: 15e6, totalError: 60e6, file: 2e6, audio: 1e6, imageSide: 1024, onScreenMax: 256, fontFamilies: 2, fontFaces: 4 });

const IMAGE_RE = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
const AUDIO_RE = /\.(?:ogg|mp3|m4a|wav|aiff?)$/i;
const FONT_RE = /\.(?:woff2?|ttf|otf)$/i;
const CODE_RE = /\.(?:[cm]?js|css|html?)$/i;
const UNCOMPRESSED_AUDIO_RE = /\.(?:wav|aiff?)$/i;
const SOURCE_MAP_RE = /\.map$/i;
const SIZED_IMAGE_RE = /\.(?:png|jpe?g|webp)$/i;
const MUSIC_DIR_RE = /(^|\/)(music|bgm|soundtracks?|ost|songs?|tracks?)\//i;
/** A picture that is meant to be large: many frames in one file, or one that fills the screen. */
const LARGE_BY_NAME_RE = /(?:^|[\\/_.\s-])(?:sprite)?(?:sheets?|atlas(?:es)?|tilesets?|tiles|tilemap|strip|font|fonts|background|backdrop|bg|sky|skybox|title|splash|logo|cover|poster|banner|og|screenshot|map|world|panorama|parallax|lut)(?=[\\/_.\s-]|\d|$)/i;
const SHEET_DATA_EXTS = ['.json', '.atlas', '.xml', '.fnt', '.tsj', '.tmj'];
const MAX_FILES = 100_000;
/** How much of a JPEG is read to find its size (metadata may come first). */
const JPEG_HEAD_BYTES = 256 * 1024;

/** A size for a message: MB of 1,000,000 bytes, kB under 0.1 MB. */
export const mb = (bytes: number) => (bytes >= 99.95e6 ? `${Math.round(bytes / 1e6)} MB` : bytes >= 1e5 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} kB`);

/** Every file under a folder (links not followed), as { rel, bytes }; `capped` when there are more than MAX_FILES. */
function filesUnder(root: string) {
  const out: Array<{ rel: string; bytes: number }> = [];
  let capped = false;
  const visit = (rel: string) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, ...rel.split('/').filter(Boolean)), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (out.length >= MAX_FILES) {
        capped = true;
        return;
      }
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(child);
      else if (e.isFile()) {
        try {
          out.push({ rel: child, bytes: lstatSync(path.join(root, ...child.split('/'))).size });
        } catch {
          // gone since the listing
        }
      }
    }
  };
  visit('');
  return { files: out, capped };
}

/** The first `n` bytes of a file, or null when it cannot be read. */
function head(file: string, n: number) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(n);
    const got = readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, got);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The pixel size in the header of a PNG, JPEG or WebP file's first bytes, or null when they hold none.
 */
export function imageSize(buf: Buffer | null): { width: number; height: number } | null {
  if (!buf || buf.length < 12) return null;
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      if (marker === 0xff) {
        i += 1; // padding
        continue;
      }
      if (marker >= 0xd0 && marker <= 0xd9) {
        i += 2; // a marker with no length
        continue;
      }
      // a start-of-frame segment holds the height and the width
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return null;
  }
  if (buf.length >= 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = buf.toString('latin1', 12, 16);
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L' && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
  }
  return null;
}

/**
 * The on-screen sizes in px that art/direction.md gives under its "on-screen sizes" heading ("player 48 px", "tiles
 * 32x32 px", "enemies 32-64 px"), without the logical resolution. Null when the page, the heading or the sizes are
 * missing (or the section is still a TODO).
 */
export function onScreenSizes(markdown: unknown): number[] | null {
  if (typeof markdown !== 'string') return null;
  const lines = markdown.split(/\r?\n/);
  const at = lines.findIndex((l) => /^#{1,6}\s.*\bon-screen sizes?\b/i.test(l));
  if (at < 0) return null;
  const body = [];
  for (let i = at + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) body.push(lines[i]);
  const out = [];
  for (const clause of body.join('\n').split(/[;\n|,]|\.\s/)) {
    if (/\bTODO\b/.test(clause) || /\b(?:logical|resolution|letterbox\w*|viewport|window|canvas|device|backbuffer)\b/i.test(clause)) continue;
    for (const m of clause.matchAll(/(\d+(?:\.\d+)?)(?:\s*(?:[x×]|-|–|to)\s*(\d+(?:\.\d+)?))?\s*px\b/gi)) {
      out.push(Number(m[1]));
      if (m[2]) out.push(Number(m[2]));
    }
  }
  return out.length ? out : null;
}

/** A built file's name without its extension and without the 8-character content hash a bundler appends ("Inter-Bold-DkJ3s_9a"). */
function faceName(rel: string) {
  const stem = rel.split('/').pop()!.replace(/.[^.]+$/, '');
  const m = /[-.]([A-Za-z0-9_-]{8})$/.exec(stem);
  // a hash holds a digit, a dash or an underscore, or letters in no word's case ("SemiBold" is a weight, not a hash)
  const hashed = m && (/[\d_-]/.test(m[1]) || !/^[A-Z]?[a-z]+(?:[A-Z][a-z]+)*$|^[A-Z]+$/.test(m[1]));
  return hashed ? stem.slice(0, m.index) : stem;
}

/** A font file's family: its name without the build's hash, its weight and style words and its subset. */
export function fontFamily(rel: string) {
  const stem = faceName(rel);
  const parts = stem.split(/[-_.\s]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean);
  const STYLE_RE = /^(?:thin|hairline|extra|ultra|semi|demi|light|regular|normal|book|medium|bold|black|heavy|italic|oblique|variable|vf|wght|ital|latin|cyrillic|greek|ext|subset|webfont|\d{3}|v\d+)$/i;
  const family = [];
  for (const p of parts) {
    if (STYLE_RE.test(p) || /^(?:extra|ultra|semi|demi)?(?:light|bold|black)(?:italic)?$/i.test(p)) break;
    family.push(p.toLowerCase());
  }
  return family.join('-') || stem.toLowerCase();
}

/**
 * Weigh a build folder.
 * @param distRoot the build folder (absolute)
 * @param [opts] `dist`: the folder as shown in
 *   messages; `weightWhy`: ship.weight; `directionPage`: the text of art/direction.md (null: there is none)
 */
export function weighBuild(distRoot: string, { dist = 'dist', weightWhy = null, directionPage = null }: { dist?: string; weightWhy?: string | null; directionPage?: string | null } = {}): { weight: { bytes: number; files: number; images: number; audio: number; fonts: number; code: number; other: number; maps: number; largest: { file: string; bytes: number } | null; line: string }; errors: Array<{ rule: string; file: string; message: string }>; warnings: Array<{ rule: string; file: string; message: string }>; notes: string[] } {
  const all = filesUnder(distRoot);
  const { capped } = all;
  // what a player downloads: every file but the source maps
  const files = all.files.filter((f) => !SOURCE_MAP_RE.test(f.rel));
  const maps = all.files.reduce((n, f) => n + (SOURCE_MAP_RE.test(f.rel) ? f.bytes : 0), 0);
  const errors = [];
  const warnings = [];
  const notes = [];
  const sum = (re: RegExp) => files.filter((f) => re.test(f.rel)).reduce((n, f) => n + f.bytes, 0);
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  const images = sum(IMAGE_RE);
  const audio = sum(AUDIO_RE);
  const fonts = sum(FONT_RE);
  const code = sum(CODE_RE);
  const bySize = [...files].sort((a, b) => b.bytes - a.bytes || (a.rel < b.rel ? -1 : 1));
  const largest = bySize[0] ? { file: bySize[0].rel, bytes: bySize[0].bytes } : null;
  const line = `weight: ${mb(bytes)} in ${files.length} file${files.length === 1 ? '' : 's'} (images ${mb(images)}, audio ${mb(audio)}, fonts ${mb(fonts)}, code ${mb(code)})${largest ? `; largest: ${largest.file} ${mb(largest.bytes)}` : ''}${maps ? `; source maps ${mb(maps)}, not downloaded` : ''}`;
  const weight = { bytes, files: files.length, images, audio, fonts, code, other: bytes - images - audio - fonts - code, maps, largest, line };
  if (capped) notes.push(`weight: ${dist}/ holds more than ${MAX_FILES} files: only the first ${MAX_FILES} were weighed`);
  const B = WEIGHT_BANDS;

  if (bytes > B.totalError) {
    const message = `the build weighs ${mb(bytes)}, above ${mb(B.totalError)}: resize and re-encode the largest files first (${bySize.slice(0, 3).map((f) => `${f.rel} ${mb(f.bytes)}`).join(', ')})`;
    if (weightWhy) warnings.push({ rule: 'weight-total', file: dist, message: `${message} (kept: pixelriver/project.json ship.weight: ${weightWhy})` });
    else errors.push({ rule: 'weight-total', file: dist, message: `${message}; a game that needs the size records why: pixelriver project set ship.weight="<why>"` });
  } else if (bytes > B.totalWarn) {
    warnings.push({ rule: 'weight-total', file: dist, message: `the build weighs ${mb(bytes)}, above the ${mb(B.totalWarn)} starting budget: resize and re-encode the largest files first (${bySize.slice(0, 3).map((f) => `${f.rel} ${mb(f.bytes)}`).join(', ')}), or state the size and why in the final report` });
  }

  const big = bySize.filter((f) => f.bytes > B.file);
  const fixFor = (rel: string) => (IMAGE_RE.test(rel) ? 'split the sheet or lower the texture' : AUDIO_RE.test(rel) ? 're-encode the track' : /\.(?:[cm]?js|wasm)$/i.test(rel) ? 'an engine or physics binary of this size is expected; a game bundle is split with a dynamic import()' : 'split a sheet, lower a texture or re-encode a track');
  for (const f of big.slice(0, 10)) warnings.push({ rule: 'weight-file', file: `${dist}/${f.rel}`, message: `${mb(f.bytes)}, above ${mb(B.file)} for one file: ${fixFor(f.rel)}` });
  if (big.length > 10) warnings.push({ rule: 'weight-file', file: dist, message: `${count(big.length - 10, 'more file')} above ${mb(B.file)} (the smallest of them ${mb(big.at(-1)!.bytes)})` });

  for (const f of files) {
    if (!UNCOMPRESSED_AUDIO_RE.test(f.rel)) continue;
    const music = MUSIC_DIR_RE.test(f.rel) || classifyAudio(f.rel) === 'music';
    if (f.bytes > B.audio) warnings.push({ rule: 'weight-audio', file: `${dist}/${f.rel}`, message: `uncompressed audio of ${mb(f.bytes)}: re-encode it as OGG, MP3 or M4A and keep its level (pixelriver audio levels)` });
    else if (music) warnings.push({ rule: 'weight-audio', file: `${dist}/${f.rel}`, message: `music shipped uncompressed (${path.extname(f.rel).slice(1).toUpperCase()}): re-encode it as OGG, MP3 or M4A and keep its level (pixelriver audio levels)` });
  }

  const sized = files.filter((f) => SIZED_IMAGE_RE.test(f.rel));
  if (sized.length) {
    const sizes = onScreenSizes(directionPage);
    if (!sizes) notes.push('weight-image: not checked: no on-screen sizes in px under "## Resolution and on-screen sizes" on pixelriver/wiki/art/direction.md');
    else if (sizes.every((s) => s < B.onScreenMax)) {
      const names = new Set(files.map((f) => f.rel.toLowerCase()));
      const unread = [];
      for (const f of sized) {
        const stem = f.rel.replace(/\.[^./]+$/, '').toLowerCase();
        if (LARGE_BY_NAME_RE.test(f.rel.replace(/\.[^./]+$/, '')) || SHEET_DATA_EXTS.some((e) => names.has(stem + e))) continue;
        const size = imageSize(head(path.join(distRoot, ...f.rel.split('/')), /\.jpe?g$/i.test(f.rel) ? JPEG_HEAD_BYTES : 32));
        if (!size) {
          unread.push(f.rel);
          continue;
        }
        if (Math.max(size.width, size.height) > B.imageSide) warnings.push({ rule: 'weight-image', file: `${dist}/${f.rel}`, message: `${size.width}x${size.height} px, and art/direction.md gives no on-screen size above ${Math.max(...sizes)} px: resize it to at most twice the size it is drawn at (a sheet of frames or a full-screen picture is fine as it is)` });
      }
      if (unread.length) notes.push(`weight-image: the pixel size of ${unread.slice(0, 3).join(', ')}${unread.length > 3 ? ` and ${unread.length - 3} more` : ''} could not be read from the file header, so ${unread.length === 1 ? 'it was' : 'they were'} not checked`);
    }
  }

  const fontFiles = files.filter((f) => FONT_RE.test(f.rel));
  const faces = new Set(fontFiles.map((f) => faceName(f.rel).toLowerCase()));
  const families = new Set(fontFiles.map((f) => fontFamily(f.rel)));
  if (families.size > B.fontFamilies || faces.size > B.fontFaces) {
    warnings.push({ rule: 'weight-fonts', file: dist, message: `${families.size} font famil${families.size === 1 ? 'y' : 'ies'} in ${count(faces.size, 'face')} (${[...families].slice(0, 5).join(', ')}), above ${B.fontFamilies} families or ${B.fontFaces} faces: drop the weights and families no screen uses` });
  }
  return { weight, errors, warnings, notes };
}

/** The text of the wiki's art/direction.md, or null when there is none. */
export function readDirectionPage(projectRoot: string) {
  try {
    return readFileSync(path.join(projectRoot, 'pixelriver', 'wiki', 'art', 'direction.md'), 'utf8');
  } catch {
    return null;
  }
}
