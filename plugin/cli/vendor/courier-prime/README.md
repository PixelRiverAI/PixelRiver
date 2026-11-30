# Courier Prime 700

`courier-prime-latin-700-normal.woff2` is Courier Prime Bold, Latin subset, as published in the npm package
`@fontsource/courier-prime` 5.2.8 (`files/courier-prime-latin-700-normal.woff2`, 19,348 bytes, unmodified).

It is the face of PixelRiver's titles and wordmark. `cli/lib/ui-kit.mjs` reads the file once and writes it into each
page's CSS as a `data:` URL, so a page stays self-contained and fetches nothing; the page server allows fonts from
`data:` only.

To update: copy the same file from a newer `@fontsource/courier-prime`, keep the file name, and update the version
here and in both THIRD_PARTY_NOTICES.md files. In the development repository, `node share/sync-ui-tokens.mjs` then
rewrites the copy `docs/system-map.html` embeds.

License: SIL Open Font License 1.1, Copyright 2015 The Courier Prime Project Authors, in LICENSE.
