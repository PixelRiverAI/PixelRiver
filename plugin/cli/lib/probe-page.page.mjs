// The probe page's page code, a function whose text ships into the page: probe-page.mts tickFrames passes
// tickFramesProbe to page.evaluate, which ships its toString(). Node strips a .mts file's types by blanking them with
// spaces, so a typed function would ship the gaps: it stays JavaScript, typed by probe-page.page.d.mts beside it and
// checked by tsconfig.page.json as page code. Its text is the arrow probe-page.mts passed inline before it moved here,
// byte for byte.

/**
 * In the page: tick `count` single frames through the playtest kit, yielding a microtask after each so every frame's
 * paint is its own probe burst; a refused tick comes back with `done`, the frames done before it.
 */
export const tickFramesProbe = async (count) => {
          const kit = window.__playtest;
          let out = null;
          for (let i = 0; i < count; i++) {
            out = kit.tick(1);
            if (out && out.ok === false) return { ...out, done: i };
            await Promise.resolve(); // end the probe's burst: this frame's paint is one sample
          }
          return out;
        };
