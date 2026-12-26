export type Value=number|string|boolean
/** Optional on text fields. Empty value selects built-in content, otherwise use
 * the credited assets/river/<sha256>.<extension> relative path supplied by the host. */
export interface AssetSlot {
 kind:'image'|'sprite'|'tileset'|'audio'|'model'|'font'
 width?:number; height?:number; frames?:number; fps?:number; tileWidth?:number; tileHeight?:number
 animations?:string[]; durationMs?:number
}
export interface Field {label:string; type:'number'|'color'|'boolean'|'enum'|'text'; value:Value; min?:number; max?:number; step?:number; options?:string[]; unit?:string; priority?:number; group?:string; help?:string; asset?:AssetSlot}
/** Creator diagnostics are ephemeral. Expose regular editable settings through objects(). */
export interface Workshop {
 /** id and field name the setting that this value follows, so that an editor
  * can show both together. min and max are the ends of its scale. */
 readouts?:Array<{label:string;value:Value;unit?:string;id?:string;field?:string;min?:number;max?:number}>
 actions?:Array<{id:string;label:string}>
}
/** Whole CSS viewport fractions, including insets. The origin is the top left
 * of cell (0,0) and can be negative when the camera is inside the map. */
export interface LevelGrid {left:number;top:number;dx:number;dy:number}
export interface LevelTile {code:string;label:string;color:string}
/** Size in cells from the bottom middle of a sprite's anchor cell.
 * Set behind for scenery painted behind every layer's interactive contents. */
export interface LevelFootprint {w:number;h:number;behind?:boolean}
/** Optional second-screen controls. Keep a one-screen fallback. A choice
 * proposes an edit through api.propose just like a physical button. */
export interface EditorDeck {
 title:string
 hint:string
 rows:{id:string,label:string,value:string,stepper?:boolean,selected?:boolean}[]
 grid?:{columns:number,cells:{id:string,label:string,selected?:boolean}[],
   /** Optional sticky paint tools. A step-zero choice selects one in the game.
    * Keep cell taps useful on hosts which only present the grid. */
   brushes?:{id:string,label:string,selected?:boolean}[]}
}
/** A game-owned menu that a second screen can present during play.
 * IDs are scoped to this menu. The game's ordinary inputs still work. */
export interface LevelMenu {
 id:string; title:string; selected:string; enabled?:boolean
 choices:readonly {id:string;label:string;detail?:string}[]
}
/** Use kind "background" for rectangular scenery. Provide live bounds for
 * picking behind the foreground. Use pick() itself for irregular shapes. */
export interface Obj {id:string;label:string;kind?:string;parent?:string;description?:string;
 /** Optional query hints. Greater layers appear nearer. Use kind "rule" with
  * ordinary fields to expose exactly the rule choices the game supports. */
 visible?:boolean; layer?:number;
 /** Explicit, public design proposals. Workshop actions remain separate. */
 tools?:Array<{id:string;label:string}>;
 /** Reusable editor slot. Expose enabled:boolean, initially false. Keep a stable id while disabled. */
 palette?:string;
 /** LevelMap describes levelLayer rows and levelSprite slots. Edits are
  * ordinary typed fields. Only include grid for the active editor camera. */
 level?:{width:number;height:number;tiles:LevelTile[];grid?:LevelGrid}|{color:string;footprint?:LevelFootprint};
 /** Initial world position and pose for this slot, evaluated in the active editor view. */
 placement?:Record<string,number>;fields:Record<string,Field>}
export interface Hit {id:string;x:number;y:number;w:number;h:number;layer?:number}
/** The five groups an editor sorts everything into. */
export type Section='look'|'place'|'moves'|'sound'|'rules'
/** What the settings of a game are about, in plain words. Read once when the
 * game starts. A path is 'objectId/setting'. A line about something the game
 * does not have is left out. Anything of the wrong shape, or a guide of more
 * than 48 KB, is ignored as a whole. checkGuide() holds all limits. */
export interface Guide {
 /** Group of an object ('sky'), a setting ('sky/music') or a tool ('crane/sunset'). The longer path wins. */
 sections?:Record<string,Section>
 /** What matters most, best first, up to 12. The first three stand in the small tray. */
 stars?:string[]
 /** Settings without a place of their own, and what they are about. Object ids or names of a kind. */
 about?:Record<string,string[]>
 /** Name for several, where adding "s" is wrong. */
 many?:Record<string,string>
 /** Plain words, up to 32 characters. Needed for choices, whose values are raw ids. */
 words?:Record<string,{label?:string;unit?:string;options?:Record<string,string>}>
 /** Movements of a figure, by object id. */
 clips?:Record<string,Clip[]>
 /** One object for each moment. */
 sounds?:SoundMoment[]
 /** Things whose way can be drawn: id -> setting with the points. */
 ways?:Record<string,string>
 /** Setting that says how much of the level is used. */
 length?:string
 /** True only if apply() never moves the player, the clock or collected things. */
 keepsRun?:boolean
 /** Settings that must start the game over all the same. The app says so before. */
 restarts?:string[]
}
/** slot, frames, speed, loop, hold: names of settings of the same object. See clipFrame(). */
export interface Clip {id:string;label:string;slot:string;frames?:string;speed?:string;loop?:string;hold?:string}
/** One moment with a sound. loudness, pitch, start, end: names of settings of `object`. See createSounds(). */
export interface SoundMoment {object:string;label:string;slot:string;loudness?:string;pitch?:string;start?:string;end?:string}
/** In squares of the level, counted from its top left corner. Without a level, or with an editorDeck,
 * in units of viewBounds, so that the way fits the picture of drawLevel. */
export interface Movement {
 /** Up to 96. */
 points:[number,number][];closed?:boolean
 /** Up to 4, `at` counts the points from 0. Moving the handle by one square changes the setting by `per`. */
 handles?:{at:number;path:string;axis:'x'|'y';per:number}[]
}
/** One line about how far the player has come. text up to 40 characters, next up to 60. share from 0 to 1,
 * more counts as 1, and no number (a goal of 0) is left out. */
export interface Progress {text:string;next?:string;share?:number}
/** Normal player viewport and level size in world units. Origin is top left. */
export interface ViewBounds {x:number;y:number;w:number;h:number;worldWidth:number;worldHeight:number}
/** Temporary editor view. Center in world units, zoom relative to the player. */
export interface InspectionView {x:number;y:number;zoom:number}
export type PerformanceTier = 'low' | 'balanced' | 'high'
/** Live, local feedback from the SDK's active frame loop. Use for drawing only. */
export interface RenderQuality {
 readonly tier: PerformanceTier
 /** Cap canvas/WebGL backing scale here. CSS coordinates, safe areas and aim stay unchanged. */
 readonly renderDpr: number
 /** Decorative density multiplier (0.4, 0.7, 1). Never scale gameplay or simulation with it. */
 readonly effects: number
 /** Recent delivered frames per second and mean frame interval. Zero until enough samples. */
 readonly fps: number
 readonly frameMs: number
}
export interface Frame {
 /** True while the second display is polling for game menus, including during play between menus. */
 readonly levelMenuVisible?:boolean
 readonly editorDeckVisible?:boolean
 width:number;height:number;top:number;bottom:number;left?:number;right?:number;dpr:number;reducedMotion:boolean
 readonly quality: RenderQuality
 /** Initial HUD requested by the host. Read input.source for live changes. */
 preferredInput: InputSource
 /** Current CSS viewport. Recompute composition and pick regions on every resize. */
 aspect:number;landscape:boolean
 /** The safe drawing rectangle, excluding hardware insets only. */
 safe:{x:number;y:number;w:number;h:number}
}
export type InputMode = 'pointer' | 'actions'
export type InputSource = 'touch' | 'keyboard' | 'gamepad'
export type InputButton = 'primary' | 'secondary' | 'extra' | 'l1' | 'r1' | 'l2' | 'r2'
export interface PlayerInput {
 /** Host preference on the first draw, then the source of actual input. */
 readonly source:InputSource
 /** True after real keyboard or controller activity, never merely by preference. */
 readonly engaged:boolean
 /** Show controller hints. Respects the host's touch default despite an idle pad.
  * Keep actual touch input enabled. Only dedicated virtual buttons, sticks and
  * hints use data-river-touch. Never tag the playfield, a shared input surface
  * or a container that also holds the scene. */
 readonly gamepadConnected:boolean
 /** Raw controller availability. Do not use for HUD selection. */
 readonly gamepadAvailable:boolean
 readonly mode:InputMode
 use:(mode:InputMode)=>void // Default pointer. Opt into actions for direct movement and buttons.
 readonly x:number // -1 left, +1 right. Axes are neutral in pointer mode.
 readonly y:number // -1 up, +1 down
 readonly primary:boolean // held Space/Enter or A
 readonly secondary:boolean // held X or B
 readonly extra:boolean // held F or gamepad X
 readonly direction:readonly [number,number] // fresh D-pad/stick edge including a tap released between ticks
 readonly l1:boolean; readonly r1:boolean // game bumpers
 readonly l2:boolean; readonly r2:boolean // triggers, including analog axis thresholds
 pressed:(button:InputButton)=>boolean // True during one tick, including taps between frames
 label:(button:InputButton)=>string // Tap / Space / A or Hold / X / B
}
export interface API {
 root: HTMLDivElement; frame:Frame; mode:'edit'|'play'; muted:boolean; input:PlayerInput;
 /** Same live object as frame.quality. Read tier/effects for rendering, keep tick(dt) independent. */
 readonly quality: RenderQuality
 audio:()=>AudioContext|null; master:()=>GainNode|null; // lazy unlocked when unmuted, route to master
 changed:()=>void; // call after discrete input/state changes to checkpoint, debounced
 /** In an active game-drawn editor, ask the host to apply a single undoable
  * edit. Wait for apply() before changing design or acknowledging success. */
 propose:(id:string,changes:Record<string,Value>)=>void
}
export interface Game {
 /** Optional build-only, full-bleed box art. Draw the title once on the supplied
  * detached canvas and return true, or false for the compositor fallback.
  * Keep the running game and its saved state unchanged. */
 drawCover?:(context:CanvasRenderingContext2D,layout:'portrait'|'compact'|'wide',title:string)=>boolean;
 workshop?:()=>Workshop
 /** Test a mechanic in the current scene. Never change design fields, unlocks or purchases.
  * A game that takes the spot, in the same units as a Movement, for its action 'here' can be tried
  * from any place. */
 tryAction?:(id:string,spot?:{x:number;y:number})=>void
 /** What the settings are about. See Guide. */
 guide?:()=>Guide
 /** Draw this part of the level on a separate canvas, as it looks at rest, and stretch it over
  * the whole canvas. The view is in squares of the level. A game with an editorDeck always draws in
  * units of viewBounds, without that hook in CSS pixels of the screen, also if it has squares: they
  * are a pattern or boards. So does a game without a level. A host that names no part gets the
  * whole level, in those games the view of viewBounds(), else the whole screen. The answer to the
  * host names the part. With `layer` draw only that layer (or that background) and leave the rest
  * see-through. Leave out the objects named in `without`. Return what can be touched in canvas
  * pixels, front first, up to 200, or false if there is no such picture. Never change camera, game
  * or save. */
 drawLevel?:(context:CanvasRenderingContext2D,view:{x:number;y:number;w:number;h:number},
  options:{layer?:string;without?:readonly string[]})=>Hit[]|false
 /** The way of a thing, or the jump of the player. */
 movement?:(id:string)=>Movement|undefined
 /** The game's own sound of a moment. The SDK loads the file of a player itself. Also asked while
  * the game is muted or stopped and audio() is null: make it with an OfflineAudioContext. */
 soundWave?:(object:string)=>Promise<AudioBuffer|undefined>
 /** How far the player has come. Asked now and then during play. */
 progress?:()=>Progress
 /** Play-only games may omit the entire editor surface. */
 objects?:()=>Obj[];
 apply?:(id:string,changes:Record<string,Value>)=>void;
 /** Optional pure cross-field check before any apply. Throw to reject the edit. */
 validateEdit?:(id:string,changes:Readonly<Record<string,Value>>)=>void;
 /** Synchronously propose changes to one object. Never mutate the game. */
 tool?:(tool:string,id:string)=>Record<string,Value>;
 /** Show or dismiss game-drawn controls. While active edit-mode DOM input
  * belongs to these controls. Use api.propose() to request a design change. */
 editor?:(active:boolean)=>void;
 /** Optional gamepad/keyboard navigation and drawing for an active custom
  * editor. Receives seconds and reads api.input while gameplay stays frozen. */
 editorTick?:(dt:number)=>void;
 editorDeck?:()=>EditorDeck|undefined;
 editorChoice?:(id:string,step:-1|0|1)=>void;
 // Return every eligible hit front-to-back, including overlapping objects.
 // Repeated taps cycle through these IDs. Omit disabled and invisible slots.
 pick?:(x:number,y:number)=>Hit[];
 /** Read-only, current CSS viewport projection. May be outside the screen.
  * Return undefined for missing objects, inactive slots and non-spatial settings. */
 bounds?:(id:string)=>Hit|undefined;
 /** Optional finder artwork for a registered object without a usable live crop.
  * Draw that ID's current appearance on this detached 96x96 transparent canvas.
  * Return true only after painting it synchronously. Keep selection, camera,
  * simulation, DOM and snapshots unchanged. Return false when unavailable. */
 drawObjectPreview?:(id:string,context:CanvasRenderingContext2D)=>boolean;
 /** Optional brush artwork on a detached 96x96 canvas. Use the same rule
  * as drawObjectPreview, including leaving gameplay and saves untouched.
  * covered means the same tile also occupies the cell immediately above. */
 drawTilePreview?:(layerId:string,code:string,context:CanvasRenderingContext2D,covered?:boolean)=>boolean;
 highlight?:(id:string|null)=>void; // default SDK renders picked rect
 // Pair these hooks to allow temporary level navigation. viewBounds always
 // describes the unmodified player view. Redraw, pick and bound objects in
 // the inspection view until null. Never include it in snapshot or edits.
 viewBounds?:()=>ViewBounds;
 /** Optional read-only list of levelSprite IDs temporarily absent in play,
  * e.g. collected items. Return up to 128. Leave authored slots enabled. */
 hiddenLevelSprites?:()=>readonly string[];
 /** Optional paired hooks. Return undefined during gameplay. Never edit
  * the design here. Keep a playable fallback whenever levelMenuVisible is false. */
 levelMenu?:()=>LevelMenu|undefined;
 levelChoice?:(id:string)=>void;
 inspectCamera?:(view:InspectionView|null)=>void;
 /** Optional Visual Finder framing for games with bounds and both camera hooks.
  * Return a proposed world view without moving the camera or changing state.
  * The SDK temporarily applies it through inspectCamera and restores the prior view. */
 focusView?:(id:string)=>InspectionView|undefined;
 // Expose persistent player camera properties as a regular kind:'camera'
 // object with fields, apply and restore, independently of inspection.
 snapshot:()=>unknown; restore:(state:unknown)=>void;
 resize?:(frame:Frame)=>void; // Also called on a quality tier change. Preserve game state and held input.
 tick?:(dt:number)=>void; // SDK RAF seconds, paused in edit/background
 mode?:(mode:'edit'|'play')=>void; pause?:()=>void; resume?:()=>void;
 mute?:(muted:boolean)=>void; dispose?:()=>void; restart?:()=>void
}
// The game's module exports create(api:API):Game, or a Promise<Game>. The SDK owns #root, viewport,
// transport and input. #root is the full viewport: overflow hidden, touch-action none, margin 0,
// border-box. Import a style.css or use inline styles. Respect --top and --bottom plus host controls at the
// top and bottom.
// A deliberate vertical swipe can cancel the current pointer stream to navigate the feed.
// In Edit the SDK blocks content input unless the host opens your editor.
// Use numeric offsetX/offsetY (px), rotationDeg (degrees) and
// scalePct (%) fields on placeable objects. Apply, render, pick and restore the transformed geometry.
// Keep game assets local: no external assets or network, no nested package.json.
// In development window.river.game is the running game, and
// window.river.send({type:'mode',payload:{mode:'edit'}}) sends it a command as a host does.
