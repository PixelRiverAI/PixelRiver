// Types for gl-programs.page.mjs (shaderInfo, whose text ships into the page) and the page-facing types of
// gl-programs.mts (which re-exports them): what shaderInfo reads and gives, loadingVisible's type (hitch ships its text
// too) and a program record of the GL probe's log. shaderInfo's own body stays untyped there: its text ships as it is.

/** What shaderInfo says of a program's two sources. */
export type ShaderInfo = { type: string; name: string; key: string; src: string; lights: number[] | null; shadows: number[] | null; lit: boolean; flags: string[]; fs: number; vs: number };
/** shaderInfo's type, kept outside its text: the function is stringified into the page. */
export type ShaderInfoFn = (vs: string, fs: string) => ShaderInfo;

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
export declare const shaderInfo: ShaderInfoFn;

/** loadingVisible's type, kept outside its text: the function is stringified into the page. */
export type LoadingVisibleFn = (sel: string) => boolean;

/** One program record of the GL probe's log (page-watch.mts glProbe: shaderInfo's fields, the time it linked, its wait). */
export type GlProgram = { t?: number; lit?: boolean; type?: string; name?: string; key?: string; src?: string; lights?: number[] | null; flags?: string[]; [field: string]: unknown };
