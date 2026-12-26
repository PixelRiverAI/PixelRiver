import type {API, Game, Guide, Obj, Value, Hit, InspectionView, EditorDeck} from './types.mts'
import {inputSource,playerInput} from './input.mts'
import {adaptiveQuality} from './quality.mts'
import {validSetting as valid,studioId} from '../studio-core.mts'
import {riverProposal,riverQuerySnapshot,riverTools,riverValue} from '../river-core.mts'
import {checkGuide,plainText} from './guide.mts'
import {createSounds,soundCut} from './sound.mts'
import {fillRows,picturePart} from './level.mts'
// Treat every host payload, including restore data, as untrusted. The game checks its own snapshots.
type Payload=Record<string,unknown>
function record(v:unknown):v is Payload {return typeof v==='object'&&v!==null&&!Array.isArray(v)}
function finite(v:unknown):v is number {return typeof v==='number'&&Number.isFinite(v)}
function bridge() {
 if(!('River' in window)||!window.River)return
 const port=window.River
 if(!record(port)||typeof port.postMessage!=='function')throw Error('Invalid player bridge')
 const send=port.postMessage.bind(port)
 return {postMessage:(message:string)=>send(message)}
}
// Geometry, pictures and readings belong to one moment. Never replay a stale
// answer, or push a changing command out of the retry history, while browsing.
const readers=new Set(['previewObjects','cleanPreview','levelArt','levelView','query','tool','workshop',
 'levelPicture','movement','progress','listen','soundWave'])
export async function mount(create:(api:API)=>Game|Promise<Game>){
 const params=new URLSearchParams(location.search),instanceId=params.get('instanceId')||'dev',buildId=params.get('buildId')||'dev'
 const native=bridge(),element=document.querySelector('#root')
 if(!(element instanceof HTMLDivElement))throw Error('Mount the player in a #root div')
 const root=element
 const style=document.createElement('style')
 style.textContent='html,body,#root{margin:0;position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}body{background:#080a10;color:#e8edf5;font:16px system-ui}*,*:before,*:after{box-sizing:border-box}button,input{font:inherit}button{cursor:pointer}'
 document.head.append(style)
 // A gesture target is often the playfield itself. Only dedicated virtual
 // controls disappear when a physical input source takes over. Check at
 // mount and layout/source changes, never on each animation frame.
 const overlayStyle=document.createElement('style')
 overlayStyle.textContent='html[data-river-gamepad="true"] [data-river-touch]:not([data-river-surface]),html[data-river-input="keyboard"] [data-river-touch]:not([data-river-surface]){display:none!important}'
 document.head.append(overlayStyle)
 document.documentElement.dataset.riverSurfaceGuard='1'
 function protectPlayfield(){
   if(!root.querySelector('canvas[data-river-touch],[data-river-touch] canvas,[data-river-surface]'))return
   // Measure in the touch layout, preserving authored visibility and
   // display modes. The rule is restored before the next paint.
   overlayStyle.disabled=true
   try {
     for(const node of root.querySelectorAll('[data-river-surface]'))node.removeAttribute('data-river-surface')
     root.removeAttribute('data-river-surface')
     const candidates=Array.from(root.querySelectorAll('canvas')).filter(canvas=>{
       const box=canvas.getBoundingClientRect()
       const w=Math.min(innerWidth,box.right)-Math.max(0,box.left)
       const h=Math.min(innerHeight,box.bottom)-Math.max(0,box.top)
       return w>=innerWidth*.65&&h>=innerHeight*.65&&
         !canvas.closest('button,[role="button"],[role="slider"],[hidden]')&&getComputedStyle(canvas).visibility==='visible'
     })
     // Prefer an engine's canvas over a decorative backdrop. An additional
     // full-size canvas on top of the scene may be a real touch-only HUD.
     const primary=candidates.find(c=>c.hasAttribute('data-engine'))??candidates[0]
     for(let n:HTMLElement|null=primary;n&&root.contains(n);n=n.parentElement){
       if(n.hasAttribute('data-river-touch'))n.dataset.riverSurface=''
     }
   }finally{overlayStyle.disabled=false}
 }
 // WebView can run modules before the first layout of an incoming page.
 while(innerWidth<1||innerHeight<1)await new Promise(requestAnimationFrame)
 let seq=0,paused=true,muted=true,disposed=false,mode:'edit'|'play'='play',audio:AudioContext|null=null,gain:GainNode|null=null,tid=0,game:Game,raf=0,last=0,selection=''
 const history=new Map<string,Payload>()
 let queryPage:ReturnType<typeof riverQuerySnapshot>|undefined
 let queryToken='',editorOpen=false,proposing=false
 function emit(type:string,payload:unknown={},replyTo?:string){
 const data={sdkVersion:1,instanceId,buildId,messageId:'s'+(++seq),type,payload,replyTo}
 if(native)native.postMessage(JSON.stringify(data))
 else window.dispatchEvent(new CustomEvent('river',{detail:data}))
 }
 // Real cutouts may be reported by the browser, the native host or both.
 // Keep the artwork full bleed. Insets describe only the obstructed part of each edge.
 const edges=['top','right','bottom','left'] as const
 const host={top:0,right:0,bottom:0,left:0}
 const probe=document.createElement('div')
 probe.style.cssText='position:fixed;visibility:hidden;pointer-events:none;inset:0;padding:'+edges.map(k=>'env(safe-area-inset-'+k+', 0px)').join(' ')
 document.body.append(probe)
 const adaptive=adaptiveQuality({cores:navigator.hardwareConcurrency,memoryGiB:'deviceMemory' in navigator&&finite(navigator.deviceMemory)?navigator.deviceMemory:undefined})
 const preferred=inputSource(params.get('preferredInput'))
 let menuUntil=0,menuPending=false
 let deckUntil=0,deckState='',deckSerial=0
 const frame={width:innerWidth,height:innerHeight,...host,dpr:devicePixelRatio||1,quality:adaptive.quality,reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
   get levelMenuVisible(){return mode==='play'&&!paused&&!document.hidden&&performance.now()<menuUntil},
   get editorDeckVisible(){return editorOpen&&mode==='edit'&&!paused&&!document.hidden&&performance.now()<deckUntil},
   preferredInput:preferred??'touch',
   landscape:false,aspect:1,safe:{x:0,y:0,w:innerWidth,h:innerHeight}}
 let signature=''
 const pointers=new Set<number>()
 let pendingRedraw=false
 function redraw(){
   if(!game||disposed)return
   if(pointers.size){pendingRedraw=true;return}
   pendingRedraw=false
   game.resize?.(frame)
   protectPlayfield()
 }
 function resize(p:unknown={}){
 if(!record(p))throw Error('Invalid frame')
 if(innerWidth<1||innerHeight<1)return
 const preference=inputSource(p.preferredInput)
 if(game&&preference){frame.preferredInput=preference;controls.prefer(preference)}
 if(game&&typeof p.gamepadConnected==='boolean')controls.hostGamepad(p.gamepadConnected)
 const ios=getComputedStyle(probe)
 for(const key of edges){
   const inset=p[key]
   if(finite(inset))host[key]=Math.max(0,inset)
   frame[key]=Math.max(host[key],parseFloat(ios.getPropertyValue('padding-'+key))||0)
 }
 Object.assign(frame,{width:innerWidth,height:innerHeight,dpr:devicePixelRatio||1,reducedMotion:typeof p.reducedMotion==='boolean'?p.reducedMotion:frame.reducedMotion})
 frame.landscape=innerWidth>innerHeight
 frame.aspect=innerWidth/innerHeight
 Object.assign(frame.safe,{x:frame.left,y:frame.top,w:Math.max(0,innerWidth-frame.left-frame.right),h:Math.max(0,innerHeight-frame.top-frame.bottom)})
 const tier=frame.quality.tier
 adaptive.resize(frame.width,frame.height,frame.dpr,p.performanceTier??params.get('performanceTier')??undefined)
 // Frame timing is not layout. A level change must not reset the input adapter.
 const next=JSON.stringify({...frame,quality:undefined,preferredInput:undefined})
 if(game&&signature===next&&tier!==frame.quality.tier)redraw()
 if(game&&signature===next)return
 if(game){queryPage=undefined;endCleanPreview();endFocus()}
 if(game)signature=next
 const style=document.documentElement.style
 style.setProperty('--river-aspect',String(frame.aspect))
 document.documentElement.dataset.riverOrientation=frame.landscape?'landscape':'portrait'
 for(const key of edges)style.setProperty('--'+key,frame[key]+'px')
 style.setProperty('--hud-top',frame.top+60+'px')
 style.setProperty('--hud-bottom',frame.bottom+64+'px')
 if(game)controls.resize()
 pendingRedraw=false
 game?.resize?.(frame)
 if(game)protectPlayfield()
 }
 resize()
 function resized(){resize()}
 addEventListener('resize',resized)
 visualViewport?.addEventListener('resize',resized)
 function sync(){
 if(gain&&audio){gain.gain.value=muted||paused||mode==='edit'?0:1
 if(!gain.gain.value)void audio.suspend().catch(()=>{})
 else void audio.resume().catch(()=>{})}
 }
 function unlock(){
 if(!muted&&!paused&&mode==='play'&&window.AudioContext){
 if(!audio){audio=new AudioContext();gain=audio.createGain();gain.connect(audio.destination)}
 sync()
 }
 return audio
 }
 function gate(e:Event){
 if(e.type==='pointerup'||e.type==='pointercancel'){
   if(e instanceof PointerEvent)pointers.delete(e.pointerId)
   if(pendingRedraw)wake()
   // A mode change or pause can itself cancel a captured pointer. Let its
   // owner receive that cancellation even if new interactions are gated.
   if(e.type==='pointercancel')return
 }
 if(editorOpen&&!paused&&!document.hidden&&(e.type==='keydown'||(e.target instanceof Node&&root.contains(e.target))))return
 if(paused||mode==='edit'){e.stopImmediatePropagation();if(e.cancelable)e.preventDefault()}
 else if(e.type==='pointerdown'||e.type==='click'){
   if(e.type==='pointerdown'&&e instanceof PointerEvent)pointers.add(e.pointerId)
   unlock()
 }
 }
 const events=['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','click','mousedown','mouseup','keydown']
 for(const e of events)addEventListener(e,gate,{capture:true,passive:false})
 // Index the authored map on registry reads. The lower display can then
 // follow the camera without serializing a snapshot or scanning objects.
 let liveMap:{cols:number;rows:number;player?:string;sprites:Set<string>}|undefined
 let guide:Guide|undefined,squares:{w:number;h:number}|undefined
 function readObjects():Obj[]{return game.objects?game.objects():[]}
 function registry(){
   const objects=readObjects()
   for(const o of objects){
     if(o.tools!==undefined)riverTools(o)
     for(const f of Object.values(o.fields)){
       if(f.asset!==undefined&&!riverValue(f,f.value))throw Error('Invalid asset field on '+o.id)
     }
   }
   liveMap=squares=undefined
   const level=objects.find(o=>o.kind==='levelLayer')?.level
   if(level&&'width' in level&&Number.isInteger(level.width)&&level.width>0&&
      Number.isInteger(level.height)&&level.height>0){
     squares={w:level.width,h:level.height}
     if(typeof game.viewBounds==='function')
       liveMap={cols:level.width,rows:level.height,player:objects.find(o=>o.kind==='player')?.id,
         sprites:new Set(objects.filter(o=>o.kind==='levelSprite'&&studioId(o.id)).map(o=>o.id))}
   }
   return objects
 }
 function data(){return {state:game.snapshot(),objects:registry(),hit:selection?game.bounds?.(selection):undefined}}
 // Android already received the entire initial registry before resuming play.
 // Compare exact serialized values, including ordering and field changes. The
 // reference always points to init, never to an unacknowledged checkpoint.
 let initObjects:string|undefined
 function checkpoint(){
 const current=data()
 if(initObjects!==undefined&&!paused&&mode==='play'&&JSON.stringify(current.objects)===initObjects){
   emit('checkpoint',{state:current.state,hit:current.hit,objectsFromInit:true})
 }else emit('checkpoint',current)
 }
 let paintingPreview=false
 function changed(){
 if(!paintingPreview&&!tid&&!disposed)tid=window.setTimeout(save,220)
 }
 function save(){tid=0;if(game&&!disposed)checkpoint()}
 const controls=playerInput(frame,wake,unlock,(connected,source)=>{
   document.documentElement.dataset.riverGamepad=String(connected)
   document.documentElement.dataset.riverInput=source
   // Redraw static and canvas-based hints on hotplug, without interrupting
   // held axes or changing which input source last interacted with the game.
   redraw()
 },params.get('gamepad')==='1',preferred)
 const api:API={root,frame,quality:frame.quality,input:controls.input,get mode(){return mode},get muted(){return muted},audio:unlock,master(){unlock();return gain},changed,propose}
 const ring=document.createElement('div')
 document.body.append(ring)
 function highlight(hit?:Hit){
 ring.style.cssText=hit&&!game.highlight?'position:fixed;pointer-events:none;z-index:2147483647;box-shadow:0 0 0 3px #64d6ff,0 0 0 5px #001326a6;border-radius:14px;left:'+hit.x+'px;top:'+hit.y+'px;width:'+hit.w+'px;height:'+hit.h+'px':'display:none'
 }
 function loop(t:number){
 raf=0
 if(disposed||paused||document.hidden||(mode==='edit'&&!editorOpen))return
 const dt=last?Math.min(.06,(t-last)/1000):0;last=t
 controls.step(dt)
 if(editorOpen){
   game.editorTick?.(dt)
   controls.finish()
   wake()
   return
 }
 game.tick?.(dt)
 controls.finish()
 // Drawing apps may cancel a live stroke on resize. Collect timing throughout
 // a gesture, then switch detail only after the game sees its release tick.
 const ready=!pointers.size&&!controls.input.primary
 if((game.tick&&adaptive.sample(t,ready))||(pendingRedraw&&ready))redraw()
 wake()
 }
 function wake(){
 if(raf||disposed||paused||document.hidden)return
 if(editorOpen?(game?.editorTick||controls.driving):
   mode==='play'&&(game?.tick||controls.driving||(pendingRedraw&&!pointers.size&&!controls.input.primary)))raf=requestAnimationFrame(loop)
 }
 function resetFrames(){cancelAnimationFrame(raf);raf=0;last=0;adaptive.reset()
   if(paused||mode==='edit'||document.hidden)pointers.clear()
 }
 function visibility(){
   queryPage=undefined
   if(document.hidden){endCleanPreview();endFocus();endListen()}
   resetFrames();wake()
 }
 document.addEventListener('visibilitychange',visibility)
 function active(){resetFrames();sync()
 controls.enable(!disposed&&!paused&&(mode==='play'||editorOpen))
 wake()
 }
 // Camera panning is a preview only. Neither a property change nor a save
 // should be required to explore a level. The game owns all world geometry.
 let inspection: InspectionView|null = null
 // Per-mount only. A playtest must use the player camera, even when we
 // keep an inspection position to restore on the next edit command.
 let parkedView: InspectionView|null = null
 function supportsInspection(){return typeof game.inspectCamera==='function' && typeof game.viewBounds==='function'}
 function supportsPreview(){return typeof game.bounds==='function'}
 function supportsReferences(){return supportsPreview()&&typeof game.drawObjectPreview==='function'}
 function supportsFocus(){return supportsInspection()&&supportsPreview()&&typeof game.focusView==='function'}
 // PixelCopy needs several frames without the editor's current highlight.
 // Keep the selection and cached picks intact. Only suppress its paint.
 // A newer capture can take over before the previous host request unwinds.
 let captureNumber=-1,cleanTimer=0
 let gameMarker:string|null=null
 function paintMarker(id:string|null){
   if(!gameMarker)return
   paintingPreview=true
   try{game.highlight?.(id)}finally{paintingPreview=false}
 }
 function endCleanPreview(restore=true){
   if(!cleanTimer)return
   clearTimeout(cleanTimer)
   cleanTimer=0
   ring.hidden=focusing
   // A bad custom highlighter must not prevent dismissal or teardown.
   if(restore)try{paintMarker(gameMarker)}catch{}
 }
 function cleanPreview({token,active}:{token:unknown;active:unknown}){
   const number=typeof token==='string'?Number(token.slice(7)):NaN
   if(!Number.isSafeInteger(number)||number<0||token!=='capture'+number||typeof active!=='boolean')
     throw Error('Invalid capture request')
   if(!active){
     if(number===captureNumber)endCleanPreview()
     return {active:false}
   }
   if(mode!=='edit'||document.hidden||!supportsPreview())throw Error('Clean preview unavailable')
   if(number<=captureNumber)return {active:number===captureNumber && !!cleanTimer}
   captureNumber=number
   const alreadyHidden=!!cleanTimer
   clearTimeout(cleanTimer)
   cleanTimer=window.setTimeout(()=>endCleanPreview(),3000)
   if(!alreadyHidden){
     ring.hidden=true
     try{paintMarker(null)}catch(error){endCleanPreview();throw error}
   }
   return {active:true}
 }
 function levelGeometry(){
   if(!game.viewBounds)throw Error('Level view unavailable')
   const {x,y,w,h,worldWidth,worldHeight}=game.viewBounds()
   if(![x,y,w,h,worldWidth,worldHeight].every(Number.isFinite)||
      Math.min(w,h,worldWidth,worldHeight)<=0)throw Error('Invalid level geometry')
   const minZoom=Math.min(1,Math.max(.1,Math.min(w/worldWidth,h/worldHeight)))
   return {x,y,w,h,worldWidth,worldHeight,minZoom}
 }
 function clampCenter(value:number,base:number,world:number,zoom:number){
   if(!Number.isFinite(value))throw Error('Invalid level position')
   const half=Math.min(world,base/zoom)/2
   return Math.min(world-half,Math.max(half,value))
 }
 // The finder never falls back to an earlier pick. Copy just the current
 // rectangle, even if a game reuses a scratch hit for successive projections.
 function projection(id:string):Hit|undefined {
   try{
     const hit=game.bounds?.(id)
     if(!hit||hit.id!==id)return
     const {x,y,w,h}=hit
     if(isBox(hit))return {id,x,y,w,h}
   }catch{/* One unavailable projection must not hide the remaining objects. */}
 }
 function isBox({x,y,w,h}:Hit){
   return [x,y,w,h].every(Number.isFinite)&&w>0&&h>0&&Number.isFinite(x+w)&&Number.isFinite(y+h)
 }
 // Match FinderBox.usable. The host still owns crop validation, and live
 // scene geometry never comes from the detached artwork.
 function hasCrop({x,y,w,h}:Hit){
   return Math.min(frame.width,x+w)-Math.max(0,x)>=w*.18 &&
     Math.min(frame.height,y+h)-Math.max(0,y)>=h*.18
 }
 // A fresh canvas prevents an incomplete callback from reusing a previous
 // item's pixels, even when the objects share a sprite.
 function previewPng(paint:(ctx:CanvasRenderingContext2D)=>boolean|undefined){
   const canvas=document.createElement('canvas')
   canvas.width=canvas.height=96
   const ctx=canvas.getContext('2d')
   if(!ctx||paint(ctx)!==true||canvas.width!==96||canvas.height!==96)return
   if(!ctx.getImageData(0,0,96,96).data.some((v,i)=>i%4===3&&v>0))return
   const url=canvas.toDataURL('image/png'),prefix='data:image/png;base64,'
   if(!url.startsWith(prefix))return
   const png=url.slice(prefix.length)
   if(png.length&&png.length<=52000)return png
 }
 function menuProjection(){
   if(mode!=='play'||paused||document.hidden||!game.levelChoice||!game.levelMenu)return
   const menu=game.levelMenu()
   // A game may have no choices between title and victory. The host still
   // polls during play, so the first result frame can use its deck layout.
   // Distinguish this intentional gap from a malformed menu (undefined).
   if(menu===undefined)return null
   const key=(s:unknown)=>studioId(s)&&s.length<=48
   if(!menu||!key(menu.id)||!plainText(menu.title,48)||!Array.isArray(menu.choices)||
      menu.choices.length<1||menu.choices.length>4||
      (menu.enabled!==undefined&&typeof menu.enabled!=='boolean'))return
   const ids=new Set<string>(),choices:{id:string,label:string,detail?:string}[]=[]
   for(const {id,label,detail} of menu.choices){
     if(!key(id)||ids.has(id)||!plainText(label,32)||detail!==undefined&&!plainText(detail,64))return
     ids.add(id)
     choices.push({id,label,...(detail&&{detail})})
   }
   if(!ids.has(menu.selected))return
   return {id:menu.id,title:menu.title,selected:menu.selected,enabled:menu.enabled!==false,choices}
 }
 function levelView(menus:boolean){
   menuUntil=0
   if(!liveMap||mode!=='play'||document.hidden)return {}
   const previous=paintingPreview
   paintingPreview=true
   try{
     const {cols,rows,player,sprites}=liveMap
     const {x,y,w,h,worldWidth,worldHeight}=levelGeometry()
     const left=-x/w,top=-y/h,dx=worldWidth/cols/w,dy=worldHeight/rows/h
     if(![left,top,dx,dy].every(Number.isFinite)||dx<=0||dy<=0)return {}
     const hit=player&&supportsPreview()?projection(player):undefined
     const anchor=hit?{u:(hit.x+hit.w/2)/frame.width,v:(hit.y+hit.h)/frame.height}:undefined
     let hidden:string[]|undefined
     try{
       const ids=game.hiddenLevelSprites?.()
       if(Array.isArray(ids)&&ids.length)hidden=ids.slice(0,128).filter(id=>sprites.has(id))
     }catch{/* Optional transient visibility. */}
     let menu
     if(menus)try{menu=menuProjection()}catch{/* Keep the game controls and map. */}
     // A disconnected or suspended presentation cannot strand a player.
     if(menu!==undefined){menuUntil=performance.now()+750;menuPending=menu===null}
     return {left,top,dx,dy,...anchor,...(hidden?.length&&{hidden}),...(menu&&{menu})}
   }catch{return {}}
   finally{paintingPreview=previous}
 }
 function levelArt(id:unknown,code:unknown,covered:boolean){
   if((mode!=='edit'&&!liveMap)||document.hidden)throw Error('Level artwork unavailable')
   if(!studioId(id)||code!==undefined&&(typeof code!=='string'||!/^[A-Z]$/.test(code)))
     throw Error('Invalid level brush')
   const previous=paintingPreview
   paintingPreview=true
   try{
     const entries=readObjects().filter(o=>o.id===id)
     if(entries.length!==1)return {}
     const item=entries[0]
     if(code===undefined){
       // A spare slot is valid palette art, but never a live finder hit.
       if(!item.palette||item.fields.enabled?.type!=='boolean'||!game.drawObjectPreview)return {}
       return {image:previewPng(c=>game.drawObjectPreview!(id,c))}
     }
     if(item.kind!=='levelLayer'||!item.level||!('tiles' in item.level)||
        !item.level.tiles.some(tile=>tile.code===code)||!game.drawTilePreview)return {}
     return {image:previewPng(c=>game.drawTilePreview!(id,code,c,covered))}
   }catch{return {}}
   finally{paintingPreview=previous}
 }
 // Reading the game for an editor never leaves a checkpoint behind.
 function peek<T>(read:()=>T):T {
   const previous=paintingPreview
   paintingPreview=true
   try{return read()}finally{paintingPreview=previous}
 }
 // Any part of the level, independent of camera, mode and pause. Nothing of it
 // reaches the screen, so it also works while the host shows its own page.
 // The answer names the part, so a host that asked for none knows its shape.
 function levelPicture({x,y,w,h,width,height,layer,without=[]}:Payload){
   if(!game.drawLevel)throw Error('Level picture unavailable')
   const part=peek(()=>picturePart({x,y,w,h},game,squares,{w:innerWidth,h:innerHeight}))
   if(!finite(width)||!Number.isInteger(width)||width<1||width>1280||
      !finite(height)||!Number.isInteger(height)||height<1||height>1024)throw Error('Invalid part of the level')
   if(layer!==undefined&&(!studioId(layer)||!readObjects().some(o=>o.id===layer)))throw Error('Unknown layer')
   if(!Array.isArray(without)||without.length>8||!without.every(studioId))throw Error('Leave out up to 8 objects')
   const canvas=document.createElement('canvas')
   canvas.width=width
   canvas.height=height
   const ctx=canvas.getContext('2d')
   if(!ctx)throw Error('Level picture unavailable')
   try{
     const found:unknown=peek(()=>game.drawLevel?.(ctx,{...part},{...(layer!==undefined&&{layer}),without:[...without]}))
     if(!Array.isArray(found)||canvas.width!==width||canvas.height!==height)return {}
     const type=layer===undefined?'image/jpeg':'image/png',prefix='data:'+type+';base64,'
     const url=canvas.toDataURL(type,.82)
     if(!url.startsWith(prefix)||url.length>1500000)throw Error('This picture is too large')
     const hits:Hit[]=[]
     for(const hit of found){
       if(hits.length===200)break
       if(!record(hit)||!studioId(hit.id)||without.includes(hit.id))continue
       const {id,x,y,w,h}=hit
       if(finite(x)&&finite(y)&&finite(w)&&finite(h)&&isBox({id,x,y,w,h})&&x<width&&y<height&&x+w>0&&y+h>0)hits.push({id,x,y,w,h})
     }
     return {image:url.slice(prefix.length),type,hits,part}
   }finally{canvas.width=canvas.height=0}
 }
 function movement(id:unknown){
   if(!game.movement||!studioId(id))throw Error('Movement unavailable')
   const way=peek(()=>game.movement?.(id))
   if(!way)return {}
   const {points,closed=false,handles=[]}=way
   const round=(n:number)=>Math.round(n*1000)/1000
   if(!Array.isArray(points)||points.length>96||!points.every(p=>Array.isArray(p)&&p.length===2&&p.every(finite))||
      typeof closed!=='boolean'||!Array.isArray(handles)||handles.length>4)throw Error('Invalid movement')
   if(!points.length)return {}
   return {points:points.map(p=>p.map(round)),closed,handles:handles.map(({at,path,axis,per})=>{
     const [object,setting,...more]=typeof path==='string'?path.split('/'):[]
     if(!Number.isInteger(at)||at<0||at>=points.length||!studioId(object)||!studioId(setting)||more.length||
        (axis!=='x'&&axis!=='y')||!finite(per)||!per)throw Error('Invalid movement')
     return {at,path,axis,per}
   })}
 }
 function progress(){
   const now=peek(()=>game.progress?.())
   if(!now)return {}
   const {text,next,share}=now
   if(!plainText(text,40)||(next!==undefined&&!plainText(next,60)))throw Error('Invalid progress')
   // Three stars of two, or a goal of 0, is no reason to lose the line.
   return {text,next,...(finite(share)&&{share:Math.min(1,Math.max(0,share))})}
 }
 // One sound for the person at the editor. The game may be stopped or muted
 // meanwhile, so this has an output of its own. It keeps one file at a time,
 // and of all others only what their waveform looks like.
 let output:{audio:AudioContext;gain:GainNode}|undefined,turn=0,quiet=0
 const waves=new Map<string,{peaks:number[];ms:number}>()
 const aside=createSounds({muted:false,mode:'play',master:()=>output?.gain??null,audio(){
   if(!output){
     const audio=new AudioContext(),gain=audio.createGain()
     gain.connect(audio.destination)
     output={audio,gain}
   }
   void output.audio.resume().catch(()=>{})
   return output.audio
 }},0)
 function soundOf(id:unknown){
   const object=readObjects().find(o=>o.id===id)
   if(!object)throw Error('Select an object again')
   const {fields}=object,moment=guide?.sounds?.find(sound=>sound.object===id)
   const number=(key?:string)=>{
     const value=key===undefined?undefined:fields[key]?.value
     return finite(value)?value:undefined
   }
   const cue={loudness:number(moment?.loudness),pitch:number(moment?.pitch),start:number(moment?.start),end:number(moment?.end)}
   const value=fields[moment?.slot??Object.keys(fields).find(key=>fields[key].asset?.kind==='audio')??'']?.value
   const file=typeof value==='string'?value:''
   return {file,cue,async read(){
     const buffer=file?await aside.load(file):await game.soundWave?.(object.id)
     return buffer instanceof AudioBuffer?buffer:undefined
   }}
 }
 async function listen(p:Payload){
   const mine=++turn
   aside.stop()
   clearTimeout(quiet)
   let ms=0
   try{
     if(p.stop!==true){
       const {cue,read}=soundOf(p.object),buffer=await read()
       // Somebody who taps through a list hears the last one only.
       if(buffer&&mine===turn){
         ms=Math.round(soundCut(buffer.duration,cue).seconds*1000)
         aside.play({buffer,...cue})
       }
     }
     return {ms}
   }finally{
     // Also after a file that is missing, or the output of the last sound stays awake.
     if(mine===turn)quiet=window.setTimeout(()=>void output?.audio.suspend().catch(()=>{}),ms+300)
   }
 }
 // The editor is closed or out of sight. A long song is worth many megabytes.
 function endListen(){if(turn)void listen({stop:true});aside.clear()}
 async function soundWave(id:unknown){
   const {file,read}=soundOf(id),known=waves.get(file)
   if(known)return known
   const buffer=await read()
   if(!buffer)return {}
   const wave={peaks:aside.peaks(buffer,96),ms:Math.round(buffer.duration*1000)}
   if(file)waves.set(file,wave)
   return wave
 }
 function referenceArt(ids:string[]){
   const references:{id:string,png:string}[]=[]
   if(!ids.length||document.hidden)return references
   const eligible=new Set<string>(),seen=new Set<string>()
   const previous=paintingPreview
   paintingPreview=true
   try{
     for(const obj of readObjects()){
       if(!ids.includes(obj.id))continue
       if(seen.has(obj.id))eligible.delete(obj.id)
       else if(!(obj.palette&&obj.fields.enabled?.value===false))eligible.add(obj.id)
       seen.add(obj.id)
     }
     let remaining=240000
     for(const id of ids){
       if(!eligible.has(id))continue
       try{
         const png=previewPng(c=>game.drawObjectPreview!(id,c))
         if(!png||png.length>remaining)continue
         references.push({id,png})
         remaining-=png.length
       }catch{/* A failed painter or unreadable canvas only drops this item. */}
     }
   }catch{/* Keep the live projections when the registry is unavailable. */}
   finally{paintingPreview=previous}
   return references
 }
 function previewObjects(ids:unknown,requestReferences:unknown){
   if(mode!=='edit'||!supportsPreview())throw Error('Object preview unavailable')
   if(!Array.isArray(ids)||ids.length>12||!ids.every(studioId))throw Error('Invalid preview IDs')
   const include=requestReferences===true&&supportsReferences()
   const hits:Hit[]=[],missing:string[]=[]
   for(const id of new Set<string>(ids)){
     const hit=projection(id)
     if(hit)hits.push(hit)
     if(include&&(!hit||!hasCrop(hit)))missing.push(id)
   }
   return {hits,width:frame.width,height:frame.height,...(include&&{references:referenceArt(missing)})}
 }
 // This temporary layer never replaces inspection, including when several
 // objects are framed in succession. It must never get parked for play.
 let focusing=false
 function endFocus(){
   if(!focusing)return
   game.inspectCamera?.(inspection?{...inspection}:null)
   focusing=false
   ring.hidden=false
 }
 function focusObject(id:unknown){
   if(mode!=='edit'||!supportsFocus())throw Error('Object focus unavailable')
   if(id!==''&&!studioId(id))throw Error('Invalid focus ID')
   endFocus()
   const {width,height}=frame
   if(id){
     try{
       const target=game.focusView?.(id)
       if(target&&Number.isFinite(target.zoom)&&target.zoom>=.1&&target.zoom<=4){
         const {w,h,worldWidth,worldHeight,minZoom}=levelGeometry()
         const zoom=Math.max(minZoom,target.zoom)
         const x=clampCenter(target.x,w,worldWidth,zoom)
         const y=clampCenter(target.y,h,worldHeight,zoom)
         focusing=true
         ring.hidden=true
         game.inspectCamera?.({x,y,zoom})
         const hit=projection(id)
         if(hit&&hit.x<width&&hit.y<height&&hit.x+hit.w>0&&hit.y+hit.h>0)
           return {hit,width,height,focused:true}
       }
     }catch{/* Restore even if the game moved the camera before rejecting the request. */}
     endFocus()
   }
   return {width,height,focused:false}
 }
 function resetInspection(){
 if(!inspection)return
 inspection=null
 game.inspectCamera?.(null)
 }
 function navigate(p:Payload) {
 if(mode!=='edit'||!game.inspectCamera||!game.viewBounds)throw Error('Level view unavailable')
 let minZoom=.1
 if(p.action==='reset')resetInspection()
 else {
 const {dx=0,dy=0,atX=.5,atY=.5,zoom:requested=inspection?.zoom??1}=p
 if(p.action!=='move'||!finite(dx)||!finite(dy)||!finite(atX)||!finite(atY)||!finite(requested)||
    atX<0||atX>1||atY<0||atY>1||requested<.1||requested>4)throw Error('Invalid level view')
 const geometry=levelGeometry()
 const {x,y,w,h,worldWidth,worldHeight}=geometry
 minZoom=geometry.minZoom
 const zoom=Math.max(requested,minZoom)
 const old=inspection??{x:x+w/2,y:y+h/2,zoom:1}
 // Pan in viewport lengths. Zoom around the moving pinch centroid. Once
 // everything fits on an axis, keep it centered instead of losing the level.
 const center=(v:number,base:number,world:number,delta:number,anchor:number)=>{
   const next=v+base*(delta/old.zoom+(anchor-.5)*(1/old.zoom-1/zoom))
   return clampCenter(next,base,world,zoom)
 }
 const view={x:center(old.x,w,worldWidth,dx,atX),y:center(old.y,h,worldHeight,dy,atY),zoom}
 game.inspectCamera({...view})
 inspection=view
 }
 hits=[]
 const hit=selection?game.bounds?.(selection):undefined
 highlight(hit)
 return {hit,zoom:inspection?.zoom??1,minZoom}
 }
 function setMode(v:'play'|'edit',remember=false){
   if(v==='play'){
     parkedView=remember ? inspection : null
     gameMarker=null
     resetInspection();highlight();game.highlight?.(null);endListen()
   }
   mode=v
   game.mode?.(mode);active()
   if(v==='edit'&&parkedView){
     const old=parkedView
     parkedView=null
     if(!remember)return
     // Reuse navigate to validate new world geometry and clamp to bounds.
     inspection=old
     try{return navigate({action:'move',zoom:old.zoom})}
     catch{resetInspection();return {inspectionLost:true}}
   }
 }
 function pause(v:boolean){if(paused!==v){paused=v;if(v)game.pause?.();else game.resume?.()}active()}
 function mute(v:boolean){muted=v;sync();game.mute?.(muted)}
 function query(payload:Payload){
   if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid query')
   const {token,...request}=payload
   if(token!==undefined){
     if(!queryPage||queryToken!==token)throw Error('Stale query. Refresh the list.')
     return {...queryPage(request),token}
   }
   // Capture once. Further pages retain these rows even while the game runs.
   const previous=paintingPreview
   paintingPreview=true
   try{
     const hidden=new Set<string>()
     try{
       const ids=game.hiddenLevelSprites?.()
       if(Array.isArray(ids))for(const id of ids.slice(0,128))if(studioId(id))hidden.add(id)
     }catch{/* A failed optional visibility hint must leave ordinary projections usable. */}
     const page=riverQuerySnapshot(readObjects(),request,frame,
       id=>hidden.has(id)?undefined:game.bounds?.(id))
     queryToken='q'+crypto.getRandomValues(new Uint32Array(3)).join('-')
     queryPage=page
     return {...page(),token:queryToken}
   }finally{paintingPreview=previous}
 }
 // Restrict custom editors to a small, declarative surface. A creator can
 // propose changes through the usual validation and Undo path only.
 function projectedEditor():EditorDeck|undefined{
   if(!editorOpen||mode!=='edit'||paused||document.hidden||!game.editorChoice)return
   const source=game.editorDeck?.()
   if(!source)return
   const ids=new Set<string>()
   function text(s:string,max:number){
     if(!plainText(s,max))throw Error('Invalid editor label')
     return s
   }
   function entry(item:{id:string,label:string,selected?:boolean}){
     const id=item.id
     if(!studioId(id)||id.length>48||ids.has(id))throw Error('Invalid editor ID')
     ids.add(id)
     if(item.selected!==undefined&&typeof item.selected!=='boolean')throw Error('Invalid selection')
     return {id,label:text(item.label,32),selected:item.selected===true}
   }
   if(!Array.isArray(source.rows)||source.rows.length<1||source.rows.length>12)return
   const result:EditorDeck={title:text(source.title,48),hint:text(source.hint,120),rows:Array.from(source.rows,row=>{
     if(row.stepper!==undefined&&typeof row.stepper!=='boolean')throw Error('Invalid stepper')
     return {...entry(row),value:text(row.value,48),stepper:row.stepper===true}
   })}
   if(source.grid){
     const {columns,cells}=source.grid
     if(!Number.isInteger(columns)||columns<2||columns>8||!Array.isArray(cells)||!cells.length||cells.length>48)return
     result.grid={columns,cells:Array.from(cells,entry)}
     const brushes=source.grid.brushes
     if(brushes!==undefined){
       if(!Array.isArray(brushes)||!brushes.length||brushes.length>8)return
       const strip=Array.from(brushes,entry)
       if(strip.filter(b=>b.selected).length>1)return
       result.grid.brushes=strip
     }
   }
   return result
 }
 function editorProjection(){
   let deck:EditorDeck|undefined
   try{deck=projectedEditor()}catch{/* Fall back to the game's own UI. */}
   if(!deck){deckUntil=0;deckState='';return {}}
   const state=JSON.stringify(deck)
   if(state!==deckState||!frame.editorDeckVisible)deckSerial++
   deckState=state
   deckUntil=performance.now()+750
   return {deck,token:String(deckSerial)}
 }
 function editor(open:unknown){
   if(typeof open!=='boolean'||!game.editor||!game.apply||!game.objects||mode!=='edit')
     throw Error('Game editor unavailable')
   if(open!==editorOpen){
     deckUntil=0
     deckState=''
     editorOpen=false
     try{
       game.editor(open)
       editorOpen=open
     }finally{active()}
   }
   return {active:open}
 }
 function propose(id:string,changes:Record<string,Value>){
   if(!editorOpen||mode!=='edit'||paused||document.hidden||disposed||proposing)
     throw Error('Game editor inactive')
   const matches=readObjects().filter(o=>o.id===id)
   if(matches.length!==1)throw Error('Select an object again')
   const proposal=riverProposal(matches[0],changes)
   game.validateEdit?.(id,Object.freeze({...proposal.changes}))
   emit('proposal',proposal)
 }
 function tool(p:Payload){
   if(mode!=='edit'||!game.tool||!game.apply||!studioId(p.id)||!studioId(p.tool)||
     Object.keys(p).length!==2)throw Error('Game tool unavailable')
   const objects=readObjects()
   const matches=objects.filter(o=>o.id===p.id)
   if(matches.length!==1||!riverTools(matches[0]).some(t=>t.id===p.tool))throw Error('Unknown tool')
   // Tools describe a candidate edit. Even a throwing tool cannot commit an
   // early change to the design or leave a checkpoint scheduled behind it.
   const previous=paintingPreview
   const state=structuredClone(game.snapshot()),original=structuredClone(objects)
   const object=original.find(o=>o.id===p.id)
   if(!object)throw Error('Select an object again')
   paintingPreview=proposing=true
   try{
     const proposal=riverProposal(object,game.tool(p.tool,p.id))
     game.validateEdit?.(p.id,Object.freeze({...proposal.changes}))
     return proposal
   }finally{
     try{
       const after=readObjects()
       if(JSON.stringify(state)!==JSON.stringify(game.snapshot())||JSON.stringify(original)!==JSON.stringify(after)){
         game.restore(state)
         const current=new Map(readObjects().map(o=>[o.id,o]))
         for(const obj of original){
           const fields=current.get(obj.id)?.fields
           if(!fields)continue
           const changes:Record<string,Value>={}
           for(const [key,f] of Object.entries(obj.fields))
             if(studioId(key)&&fields[key]?.value!==f.value)changes[key]=f.value
           if(Object.keys(changes).length)game.apply(obj.id,changes)
         }
         throw Error('A tool must only propose changes')
       }
     }finally{paintingPreview=previous;proposing=false}
   }
 }
 function apply(edits:unknown,objects=readObjects()){
 if(!record(edits))throw Error('Invalid design edits')
 const validated:Record<string,Record<string,Value>>={}
 const undo:Record<string,Record<string,Value>>={}
 if(!Object.keys(edits).length)return undo
 if(!game.apply)throw Error('This game does not support edits')
 for(const [id,changes] of Object.entries(edits)){
 const matches=objects.filter(o=>o.id===id)
 if(!studioId(id)||matches.length!==1||!record(changes)||!Object.keys(changes).length)throw Error('Missing object or edit: '+id)
 const obj=matches[0]
 const old:Record<string,Value>={},next:Record<string,Value>={}
 for(const [key,v] of Object.entries(changes)){
 const f=Object.hasOwn(obj.fields,key)&&obj.fields[key]
 if(!studioId(key)||!f||!valid(f,v)||(f.asset!==undefined&&!riverValue(f,v)))throw Error('Unsupported value for '+id+'.'+key)
 old[key]=f.value
 next[key]=v
 }
 game.validateEdit?.(id,Object.freeze({...next}))
 validated[id]=next
 undo[id]=old
 }
 const applied:string[]=[]
 try {for(const [id,v] of Object.entries(validated)){applied.push(id);game.apply(id,v)}}
 catch(e){for(const id of applied.reverse())game.apply(id,undo[id]);throw e}
 return undo
 }
 // For an editor beside the game, running or not. The answer holds only what
 // differs, and camera, menus and previews stay as they are.
 function change(edits:unknown){
 if(!record(edits))throw Error('Invalid design edits')
 const sent=Object.values(edits),count=sent.reduce<number>((n,v)=>n+(record(v)?Object.keys(v).length:0),0)
 if(!sent.length||sent.length>64||count>500)throw Error('Change 1 to 64 objects and up to 500 settings')
 queryPage=undefined
 // As text, because a game may hand out its own objects and change them.
 const objects=readObjects(),old=new Map(objects.map(o=>[o.id,JSON.stringify(o)]))
 const before=apply(edits,objects)
 try{
 const now=registry(),fresh=new Map(now.map(o=>[o.id,o])),changes:Record<string,Record<string,Value>>={}
 for(const [id,values] of Object.entries(before)){
 const fields=fresh.get(id)?.fields
 if(!fields)throw Error('The edited object disappeared')
 changes[id]=Object.fromEntries(Object.keys(values).flatMap(key=>fields[key]?[[key,fields[key].value]]:[]))
 }
 const changed=now.filter(o=>old.get(o.id)!==JSON.stringify(o)),gone=[...old.keys()].filter(id=>!fresh.has(id))
 // The selection outlasts the edit mode. Its ring would stand still in the running game.
 const hit=mode==='edit'&&selection?game.bounds?.(selection):undefined
 if(hit)highlight(hit)
 // A slider sends many of these. Save the whole world once it rests.
 clearTimeout(tid);tid=window.setTimeout(save,400)
 return {changed,before,changes,...(gone.length&&{gone})}
 }catch(e){for(const id of Object.keys(before).reverse())game.apply?.(id,before[id]);throw e}
 }
 // Edits from a save. Only here may a row be shorter than the level.
 function grown(edits:unknown){
 if(!record(edits))return edits
 const widths=new Map(readObjects().flatMap(({id,kind,level}):[string,number][]=>
   kind==='levelLayer'&&level&&'width' in level?[[id,level.width]]:[]))
 return Object.fromEntries(Object.entries(edits).map(([id,values])=>{
   const width=widths.get(id)
   return [id,width&&record(values)?fillRows(values,width):values]
 }))
 }
 let hits:Hit[]=[]
 function command(type:string,p:unknown){
 if(!record(p))throw Error('Invalid command payload')
 if(['init','restore','mode','pause','restart','camera','apply','tryAction','highlight','dispose','focusObject','gameEditor'].includes(type)){
   menuUntil=0
   queryPage=undefined
   endCleanPreview(type!=='highlight'&&type!=='dispose'&&!(type==='mode'&&p.mode!=='edit'))
   if(type!=='focusObject')endFocus()
 }
 if(editorOpen&&(type==='dispose'||type==='restart'||type==='init'||(type==='mode'&&p.mode!=='edit'))){
   try{editor(false)}catch{/* A broken custom control cannot keep gameplay gated. */}
 }
 switch(type){
 case 'init':case 'restore':{
 parkedView=null
 resetInspection()
 const before=game.snapshot()
 try{
 if(type==='init'){resize(p.frame);mute(p.muted!==false)}
 if(p.state!=null)game.restore(p.state)
 if(p.edits)apply(grown(p.edits))
 if(type==='init'){setMode(p.mode==='edit'?'edit':'play');pause(!!p.paused)}
 const current=data()
 if(type==='init')initObjects=native&&p.reuseInitObjects===true?JSON.stringify(current.objects):undefined
 return current
 }catch(e){game.restore(before);throw e}}
 case 'snapshot':return data()
 case 'workshop':{
 const {readouts=[],actions=[]}=game.workshop?.()??{}
 return {readouts:readouts.slice(0,16),actions:game.tryAction?actions.slice(0,12):[]}
 }
 case 'tryAction':{
 const action=p.action??p.id,at=p.spot
 if(!game.tryAction||typeof action!=='string'||!game.workshop?.().actions?.some(a=>a.id===action))throw Error('Unknown test action')
 let spot:{x:number;y:number}|undefined
 if(at!==undefined){
   if(!record(at)||!finite(at.x)||!finite(at.y)||(squares&&!game.editorDeck&&(at.x<0||at.y<0||at.x>squares.w||at.y>squares.h)))
     throw Error('Choose a place inside the level')
   spot={x:at.x,y:at.y}
 }
 const state=structuredClone(game.snapshot()),before=JSON.stringify(readObjects())
 try{
 if(spot)game.tryAction(action,spot)
 else game.tryAction(action)
 if(JSON.stringify(readObjects())!==before)throw Error('Use fields to change settings')
 return data()
 }catch(e){game.restore(state);throw e}
 }
 case 'list':return {objects:registry()}
 case 'query':return query(p)
 case 'tool':return tool(p)
 case 'gameEditor':return editor(p.active)
 case 'editorDeck':return editorProjection()
 case 'editorChoice':{
   const deck=frame.editorDeckVisible?projectedEditor():undefined
   const id=p.id,step=p.step===1||p.step===-1?p.step:0
   const row=deck?.rows.find(item=>item.id===id)
   if(!deck||typeof id!=='string'||JSON.stringify(deck)!==deckState||p.token!==String(deckSerial)||
      (!row&&!deck.grid?.cells.some(item=>item.id===id)&&!deck.grid?.brushes?.some(item=>item.id===id))||
      p.step!==step||!!row?.stepper!==(step!==0))throw Error('This editor has changed')
   deckState=''
   game.editorChoice!(id,step)
   return {}
 }
 case 'mode':return setMode(p.mode==='edit'?'edit':'play',p.rememberInspection===true)??{}
 case 'mute':mute(!!p.muted);break
 case 'frame':resize(p);break
 case 'pause':pause(true);return data()
 case 'resume':pause(false);break
 case 'restart':parkedView=null;resetInspection();controls.reset();game.restart?.();changed();return data()
 case 'camera':return navigate(p)
 case 'levelView':return levelView(p.menus===true)
 case 'levelMenu':{
   const menu=menuProjection()
   menuUntil=menu!==undefined?performance.now()+750:0
   menuPending=menu===null
   return menu?{menu}:{}
 }
 case 'levelChoice':{
   const menu=frame.levelMenuVisible&&!menuPending?menuProjection():undefined
   const choice=menu?.choices.find(item=>item.id===p.id)
   if(!menu?.enabled||menu.id!==p.menu||!choice)
     throw Error('This game menu has changed')
   // Consume this projection once, but keep the upper screen in dual-display
   // mode until the next poll. A disconnected deck still expires on time.
   menuPending=true
   game.levelChoice!(choice.id)
   changed()
   return {}
 }
 case 'levelPicture':return levelPicture(p)
 case 'movement':return movement(p.id)
 case 'progress':return progress()
 case 'listen':return listen(p)
 case 'soundWave':return soundWave(p.object)
 case 'change':return change(p.edits)
 case 'levelArt':return levelArt(p.id,p.code,p.covered===true)
 case 'previewObjects':return previewObjects(p.ids,p.references)
 case 'cleanPreview':return cleanPreview({token:p.token,active:p.active})
 case 'focusObject':return focusObject(p.id)
 case 'pick': {
   if(!finite(p.x)||!finite(p.y))throw Error('Invalid coordinates')
   const current=game.pick?.(p.x,p.y).slice()??[]
   const objects=readObjects()
   // Foreground picks retain the game's own precision and order. A game
   // can also register rectangular scenery through its live edit bounds.
   if(game.bounds&&Number.isFinite(p.x)&&Number.isFinite(p.y)){
    for(const obj of objects){
     if(obj.kind!=='background'||obj.fields.enabled?.value===false||current.some(hit=>hit.id===obj.id))continue
     const b=game.bounds(obj.id)
     if(b?.id===obj.id&&[b.x,b.y,b.w,b.h].every(Number.isFinite)&&
        p.x>=b.x&&p.y>=b.y&&p.x<b.x+b.w&&p.y<b.y+b.h)current.push(b)
    }
   }
   if(!focusing)hits=current
   return {hits:current,objects}
 }
 case 'highlight': {
 if(p.id!=null&&p.id!==''&&!studioId(p.id))throw Error('Invalid selection')
 selection=p.id||'';gameMarker=selection||null;game.highlight?.(gameMarker)
 const hit=selection?(game.bounds?.(selection)??hits.find(h=>h.id===selection)):undefined
 highlight(hit);return {hit}
 }
 case 'apply':{
 const all=readObjects(),target=all.find(o=>o.id===p.id)
 if(!target||!record(p.changes))throw Error('Select an object again')
 if(p.before!==undefined){
   const proposal=riverProposal(target,p.changes)
   const expected=p.before
   if(p.scope==='type'||!record(expected)||
      Object.keys(expected).length!==Object.keys(proposal.before).length||
      Object.entries(proposal.before).some(([k,v])=>!Object.hasOwn(expected,k)||expected[k]!==v))
     throw Error('The proposed fields changed. Try again.')
 }
 const ids=p.scope==='type'&&target.kind?all.filter(o=>o.kind===target.kind && !(o.palette && o.fields.enabled?.value===false)):[target]
 const before=apply(Object.fromEntries(ids.map(o=>[o.id,p.changes])))
 const fresh=readObjects().find(o=>o.id===p.id)
 if(!fresh)throw Error('The edited object disappeared')
 const changes=Object.fromEntries(Object.keys(p.changes).map(k=>[k,fresh.fields[k].value]))
 const result=data()
 if(result.hit)highlight(result.hit)
 changed();return {...result,before:before[target.id],changes}
 }
 case 'dispose':resetInspection();pause(true);disposed=true;document.removeEventListener('visibilitychange',visibility);controls.dispose();clearTimeout(tid);turn++;clearTimeout(quiet);aside.clear();void output?.audio.close();removeEventListener('resize',resized);visualViewport?.removeEventListener('resize',resized);probe.remove();for(const e of events)removeEventListener(e,gate,true);game.dispose?.();audio?.close();ring.remove();root.replaceChildren();break
 default:throw Error('Unknown message')
 }return {}
 }
 function send(raw:unknown){
 if(disposed)return
 if(proposing)return {ok:false,error:'Cannot issue commands from a tool'}
 let msg:unknown=raw
 if(typeof raw==='string')try{msg=JSON.parse(raw)}catch{return}
 if(!record(msg)||typeof msg.type!=='string'||(msg.messageId!==undefined&&typeof msg.messageId!=='string'))return
 if(native&&(msg.instanceId!==instanceId||msg.buildId!==buildId||msg.sdkVersion!==1||!msg.messageId))return
 // Analog motion can arrive faster than the game ticks. Avoid the host reply
 // round-trip and command history for transient input state.
 if(msg.type==='input')return {ok:true,handled:controls.message(msg.payload)}
 const {type,messageId}=msg,key=readers.has(type)?undefined:messageId
 let result=key?history.get(key):undefined
 if(!result){
 const failed=(e:unknown)=>({ok:false,error:String(e)})
 try{
 const answer=command(type,msg.payload||{})
 // A sound takes a moment to load. Its answer comes when it is there.
 if(answer instanceof Promise)return answer.then(value=>({ok:true,...value}),failed).then(later=>{
   if(native&&!disposed)emit('result',later,messageId)
   return later
 })
 result={ok:true,...answer}
 }catch(e){result=failed(e)}
 if(key){history.set(key,result);if(history.size>16)history.delete(history.keys().next().value!)}
 }
 if(native)emit('result',result,messageId)
 return result
 }
 game=await create(api)
 protectPlayfield()
 // Spreading an accessor evaluates it immediately and freezes the initial
 // paused value. Keep the live getter on the browser-only inspector itself.
 Object.assign(window,{river:native?{send}:{send,game,api,get paused(){return paused}}})
 const objects=registry()
 // A broken description only costs the description.
 if(game.guide){
   const skipped:string[]=[]
   try{guide=checkGuide(game.guide(),objects,skipped)}catch(e){skipped.push(String(e))}
   if(skipped.length)console.warn('Left out of the guide: '+skipped.slice(0,20).join('; '))
 }
 // Older games know the action 'here', but not the place that comes with it.
 function startsHere(){
   try{return !!game.tryAction&&game.tryAction.length>1&&!!game.workshop?.().actions?.some(a=>a.id==='here')}catch{return false}
 }
 emit('ready',{objects,query:true,pick:!!game.pick,tool:!!(game.tool&&game.apply&&game.objects),
   ...(game.editorDeck&&game.editorChoice&&{editorDeck:true}),...(game.levelMenu&&game.levelChoice&&{levelMenu:true}),
   gameEditor:!!(game.editor&&game.apply&&game.objects),...(liveMap&&{levelView:true}),...(supportsInspection()&&{inspectCamera:true,rememberInspection:true}),
   ...(supportsPreview()&&{objectPreview:true,cleanPreview:true}),...(supportsFocus()&&{focusObject:true}),
   ...(supportsReferences()&&{objectReferences:true}),workbench:1,...(guide&&{guide}),
   ...(game.drawLevel&&{levelPicture:true}),...(game.movement&&{movement:true}),...(game.progress&&{progress:true}),
   ...((game.soundWave||guide?.sounds?.length)&&{soundWave:true}),...(startsHere()&&{startHere:true})})
 if(!native)send({type:'init',payload:{}})
}
