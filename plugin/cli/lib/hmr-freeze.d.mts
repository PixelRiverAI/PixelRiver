// Types for hmr-freeze.mjs (the hot-reload freeze whose text ships into the page). The socket comes from
// Reflect.construct with new.target, which no declared type reaches, so the function's inner closures stay untyped
// there; these type what it takes and what it puts in its place.

/** A message event as the freeze reads it. */
type SocketMessage = { data: unknown };
/** A message listener as the freeze calls it. */
type SocketListener = (this: unknown, ev: SocketMessage) => unknown;
/** What a page passes for a listener: a function, an object with handleEvent, or nothing. */
type ListenerArg = SocketListener | { handleEvent(ev: SocketMessage): unknown } | null | undefined;
type SocketListen = (this: unknown, type: string, fn: ListenerArg, opts?: unknown) => unknown;
/** A socket as the freeze wraps it: its listener methods. */
type HmrSocket = { addEventListener: SocketListen; removeEventListener: SocketListen };
type SocketArgs = [url: string | URL, protocols?: string | string[]];
/** The page's WebSocket class (or a test's stand-in): constructed, with its prototype and constants. */
type SocketClass = (new (...args: SocketArgs) => HmrSocket) & { prototype: object; CONNECTING?: unknown; OPEN?: unknown; CLOSING?: unknown; CLOSED?: unknown };
/** What the freeze puts in its place: a function the page constructs, with that prototype and those constants. */
type SocketWrapper = ((...args: SocketArgs) => HmrSocket) & { prototype: object };
/** The window the freeze works on: its WebSocket (read as the class, set to the wrapper) and the freeze's switches. */
export type HmrWindow = { get WebSocket(): SocketClass; set WebSocket(v: SocketWrapper); [key: symbol]: unknown };

/**
 * Wrap `win.WebSocket` so a `vite-hmr` socket holds back full-reload, update, prune and error from the page's start,
 * but for a full-reload that names no file (a dependency re-optimize), which goes through until the run arms it
 * (`win[Symbol.for('pixelriver.hmrFreeze')]()`); `win[Symbol.for('pixelriver.hmrArmed')]()` says whether it is armed.
 * A second call changes nothing.
 */
export declare function installHmrFreeze(win: HmrWindow): void;
