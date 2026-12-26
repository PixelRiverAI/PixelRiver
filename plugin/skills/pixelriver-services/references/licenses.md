# Licenses, credits and leak scans

Read this before the first call to a new provider, when the user asks whether they can sell the
game, and before shipping.

## Where license facts come from

- Every capability on a card has `license.byPlan` (keyed by plan id, `*` for any plan), each entry
  `{ commercial: true | false | "conditional", summary, obligations? }`, with a `source` URL and a
  `checked` date. `pixelriver services show <id>` prints it in short, `--json` in full.
- **Card summaries are a convenience.** They restate other companies' terms as of their `checked` date, may be out of
  date and are not legal advice. The provider's own terms decide.
- **The PixelRiver credit is separate.** The logo and "Made with PixelRiver" on the credits page are not a
  `CREDITS.md` line, and the unaltered badge needs no provenance record: `pixelriver services licenses` lists it as the credit.
- **The plan matters.** The key page records the user's plan when the provider cannot tell. When
  the plan is unknown, PixelRiver applies the **most restrictive** known plan and says so.
- **Free plans often forbid commercial use** (ElevenLabs free, Freesound's API terms, many
  community models). Whenever a free or unknown plan is involved, tell the user plainly and ask
  them to check the license at the card's source: the card's facts were checked on a date and
  vendors change terms.
- Local models and model marketplaces are `conditional`: each model has its own license.

## The five places a warning shows up

1. `pixelriver services suggest` rows ("free plan: not cleared for commercial games").
2. The key page, per plan, with the source link.
3. The **first call** to a provider in a project (`pixelriver http`, `service_http`): repeat this notice
   to the user in your own words.
4. Provenance records (`pixelriver/provenance/<asset path>.json`, committed): provider, capability,
   credential name, plan, the whole request (prompt and body, redacted, base64 uploads as notes, 64 KiB per field) with the model and the vendor task id, the exact model when the answer names it,
   and the license in force when the asset was made.
5. `pixelriver services licenses` before shipping.

## Third-party code

Cards with `auth.thirdPartyCode` (replicate, fal) run community models: "a model author's code
receives the inputs you send". The key page, the approve page and `pixelriver services show` print it.
Send such services only what the user would share with that author: no private art, no personal
data.

## Before shipping

```bash
pixelriver services licenses            # what every recorded asset owes; exit 1 on a blocker
pixelriver services licenses --write    # credit lines into a managed block of CREDITS.md
pixelriver scan                         # leak scan of dist/ (also: pixelriver scan <paths…>, pixelriver scan --staged)
```

- `pixelriver services licenses` reads `pixelriver/provenance/` (plus `.pixelriver/assets-meta/`, the records of files under
  `.pixelriver/`, and the image sidecars in `.pixelriver/images-meta/`). A **blocker** is a shipped asset (under `public/`, `dist/` or
  `src/assets/`, or an npm package file the build bundles) that is `commercial: false` on its recorded plan while the project is commercial
  (`pixelriver/project.json` `commercial`, default `true`); it exits 1 and names the files. Conditional
  and unknown licenses are listed as warnings, not blockers. Report every blocker and warning to
  the user; never ship over a blocker without their explicit decision (replace the asset, upgrade
  the plan, or mark the project `commercial: false` because it really is not commercial).
- `--write` keeps the block between `<!-- pixelriver:credits:start -->` and `<!-- pixelriver:credits:end -->`
  in `CREDITS.md`; the rest of the file is yours. Run it whenever a new obligation appears.
- **npm fonts (Fontsource):** record the package file once, not the hashed copy under `dist/`:
  `pixelriver provenance add node_modules/@fontsource/<font>/files/<file> --source fontsource --how "npm
  @fontsource/<font>"` (a provider id with one capability is accepted; a `dist/` build copy you name is recorded
  at its package file). The report names the package file of each unrecorded build copy. For an OFL or Apache
  font, `--write` copies the package's license to `public/licenses/<font>-<license>.txt` and adds its credit line.
- **Assets fetched outside the broker** (a Kenney pack unzipped by hand, a font file) are recorded before they ship:
  `pixelriver made <file…> --tool <the source's capability, such as kenney.assets> --what "<the pack, where it came
  from>"` records that card's licence; a source with no card is named in words (its licence is then not known):
  write its license on the asset's wiki page (`assets/<slug>.md`, section License) and add any credit line to
  `CREDITS.md` outside the managed block.
- `pixelriver scan` searches the build for the exact key values PixelRiver can read, in raw and encoded forms
  (base64, base64url, URL-encoded, JSON-escaped, gzip and brotli files decompressed once); it
  reports `file:offset → credential name`, never the value, and exits 1 on any hit. `INCOMPLETE`
  means some files could not be searched: say so. `pixelriver playtest` runs it on every build;
  `pixelriver scan --staged` checks the git index before a commit. It cannot see a key split across
  strings, UTF-16 text or hex: keys must simply never be in game code.

## What to tell the user

One short paragraph per provider used: what it made, the plan, whether commercial use is clear,
what credit is owed, and the source to check. Write the same on `pixelriver/wiki/tech/services.md`
(section License obligations).
