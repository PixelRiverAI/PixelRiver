// The scene review's embedded functions, whose text ships: scene-workflow.mts joins their source text
// (Function.prototype.toString) into EMBEDDED and writes it into each round's workflow script, so the script and the
// CLI cannot disagree. Node strips a .mts file's types by blanking them with spaces, so typed functions would ship the
// gaps: these stay JavaScript, typed by scene-workflow.page.d.mts beside them and checked by tsconfig.page.json. The
// runs of spaces in their parameter lists are where the types stood when they were TypeScript: they are kept, so each
// round's script stays the same byte for byte (taking them out changes the text that ships). No imports, no outer
// names, and nothing the Workflow runtime forbids (Date.now, Math.random, new Date()).

/**
 * The groups the script runs (embedded): at most CAPS.groups, each with its lenses, in the given order.
 */
export function boundGroups(groups                                            , caps                    ) {
  const out = [];
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!g || typeof g.group !== 'string' || !Array.isArray(g.lenses) || !g.lenses.length) continue;
    if (out.some((x) => x.group === g.group)) continue;
    if (out.length >= caps.groups) break;
    out.push(g);
  }
  return out;
}

/**
 * The lens ids the reviewers' answers scored (embedded): "03", "03 Lighting" and 3 are lens 03; with `titles` (the 15
 * lens titles in order, scene-record.mts LENSES) a title alone is too, as lensId reads it ("Lighting", "Audio (not
 * heard)", the one title a short name starts); a score outside 0-10 does not count.
 */
export function scoredLenses(answers                                                                       , titles           = [])           {
  const byTitle = (raw) => {
    const t = raw.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
    if (!t) return NaN;
    const names = (Array.isArray(titles) ? titles : []).map((x) => String(x).toLowerCase());
    const exact = names.indexOf(t);
    if (exact >= 0) return exact + 1;
    const starts = t.length >= 3 ? names.map((x, i) => (x.startsWith(t) ? i : -1)).filter((i) => i >= 0) : [];
    return starts.length === 1 ? starts[0] + 1 : NaN;
  };
  const out = [];
  for (const a of Array.isArray(answers) ? answers : []) {
    for (const l of a && Array.isArray(a.lenses) ? a.lenses : []) {
      const raw = String(l && l.lens != null ? l.lens : '');
      const m = /^\s*(\d{1,2})(?![\d])/.exec(raw);
      const n = m ? Number(m[1]) : byTitle(raw);
      const s = Number(l && l.score);
      if (!(n >= 1 && n <= 15) || !Number.isFinite(s) || s < 0 || s > 10) continue;
      const id = String(n).padStart(2, '0');
      if (!out.includes(id)) out.push(id);
    }
  }
  return out.sort();
}

/**
 * The lenses the Fill reviewer scores (embedded): those in scope no answer scored, in order.
 */
export function fillLenses(inScope          , scored          ) {
  return (Array.isArray(inScope) ? inScope : []).filter((id) => !(scored || []).includes(id));
}

/**
 * The groups whose Game Targets or hero elements the Fill reviewer scores (embedded): a group with targets (or the
 * heroes) whose reviewer died, or answered that it scored none of them. Every other target and hero keeps its
 * reviewer's score (the Fill reviewer is told to leave them out, and `pixelriver scene record` keeps the first file's).
 * @param answers in the groups' order
 */
export function owedGroups(groups                                                              , answers                                                       )                                                              {
  const out = [];
  (Array.isArray(groups) ? groups : []).forEach((g, i) => {
    const a = Array.isArray(answers) ? answers[i] : null;
    const targets = Number(g && g.targets) > 0 && (!a || Number(a.targets) === 0);
    const heroes = Boolean(g && g.heroes) && (!a || Number(a.heroes) === 0);
    if (targets || heroes) out.push({ group: g.group, targets, heroes });
  });
  return out;
}
