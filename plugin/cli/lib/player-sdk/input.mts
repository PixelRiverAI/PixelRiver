import type { Frame, InputMode, InputSource, PlayerInput } from './types.mts'

const codes = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight',
  'Space','Enter','NumpadEnter','KeyX','Escape','KeyV','KeyF','ButtonA','ButtonB','ButtonX','ButtonY',
  'ButtonL1','ButtonR1','ButtonL2','ButtonR2','KeyQ','KeyE','KeyZ','KeyC'])
const shoulders=['l1','r1','l2','r2'] as const
const textField = (target:EventTarget|null) => target instanceof Element &&
  !!target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role=textbox]')
const pointerId = 0x524956

// Synthetic pointer IDs are unknown to the browser's native capture table.
// Scope capture to this gesture's event path, delegating real contacts unchanged.
function capturePath(target:Element) {
  let capture:Element|null=null
  const undo:(()=>void)[]=[]
  for(let el:Element|null=target;el;el=el.parentElement){
    const node=el
    for(const method of ['setPointerCapture','releasePointerCapture','hasPointerCapture'] as const){
      const old=Object.getOwnPropertyDescriptor(node,method)
      if(old&&!old.configurable)continue
      const original:(id:number)=>boolean|void=node[method]
      Object.defineProperty(node,method,{configurable:true,writable:true,value(id:number){
        if(id!==pointerId)return original.call(node,id)
        if(method==='hasPointerCapture')return capture===node
        if(method==='setPointerCapture')capture=node
        else if(capture===node)capture=null
      }})
      undo.push(()=>{if(old)Object.defineProperty(node,method,old);else Reflect.deleteProperty(node,method)})
    }
  }
  return {get target(){return capture||target}, restore(){for(const reset of undo)reset()}}
}

function virtualCursor(frame:Frame) {
  const cursor=document.createElement('div'), badge=document.createElement('span')
  cursor.dataset.riverCursor=''
  cursor.setAttribute('aria-hidden','true')
  cursor.style.cssText='display:none;pointer-events:none;position:fixed;z-index:2147483647;left:0;top:0;width:20px;height:20px;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 2px #091525cf,0 2px 8px #0007'
  badge.style.cssText='position:absolute;top:15px;left:15px;padding:2px 5px;border-radius:8px;color:#b3fdea;background:#091525;font:700 11px/14px system-ui'
  cursor.append(badge)
  document.body.append(cursor)
  let x=frame.width/2,y=frame.height/2,stamp=0,timer=0
  type ActivePointer={origin:Element,path:ReturnType<typeof capturePath>,x:number,y:number,moved:boolean,mouse:boolean}
  let drag:ActivePointer|null=null

  function hide(){
    clearTimeout(timer);timer=0
    cursor.style.display='none'
    cursor.dataset.down='false'
  }
  function idle(){
    timer=0
    const delay=2500-(performance.now()-stamp)
    if(delay>0)timer=window.setTimeout(idle,delay)
    else if(!drag)hide()
  }
  function show(source:InputSource){
    if(cursor.dataset.source!==source){
      cursor.dataset.source=source
      badge.textContent=source==='gamepad'?'A':'␣'
    }
    stamp=performance.now()
    if(!timer)timer=window.setTimeout(idle,2500)
    cursor.style.display='block'
    cursor.style.transform='translate3d('+(x-10)+'px,'+(y-10)+'px,0)'
    cursor.dataset.down=String(!!drag)
    cursor.style.background=drag?'#67ffceb0':'#08111f38'
  }
  function send(target:Element,type:string,buttons:number){
    const init:PointerEventInit={clientX:x,clientY:y,bubbles:true,cancelable:true,composed:true,
      pointerId,pointerType:'mouse',isPrimary:true,pressure:buttons?.5:0,
      button:type==='pointermove'?-1:0,buttons,detail:type==='click'?1:0,view:window}
    return target.dispatchEvent(type.startsWith('mouse')?new MouseEvent(type,init):new PointerEvent(type,init))
  }
  function range(target:Element){
    if(!(target instanceof HTMLInputElement)||target.type!=='range')return
    const r=target.getBoundingClientRect()
    const fraction=Math.max(0,Math.min(1,(x-r.left)/Math.max(1,r.width)))
    const min=Number(target.min||0),max=Number(target.max||100),old=target.value
    target.value=String(min+(max-min)*(getComputedStyle(target).direction==='rtl'?1-fraction:fraction))
    if(old!==target.value)target.dispatchEvent(new Event('input',{bubbles:true}))
  }
  function press(source:InputSource){
    if(drag)return
    const origin=document.elementFromPoint(x,y)
    if(!origin||origin.closest(':disabled'))return
    const active:ActivePointer={origin,path:capturePath(origin),x,y,moved:false,mouse:false}
    drag=active
    show(source)
    const allowed=send(origin,'pointerdown',1)
    if(drag!==active)return
    active.mouse=allowed
    if(allowed&&send(origin,'mousedown',1)&&origin instanceof HTMLElement&&textField(origin)&&
      !(origin instanceof HTMLInputElement&&origin.type==='range'))origin.focus({preventScroll:true})
    range(origin)
  }
  function release(cancel:boolean){
    const active=drag
    if(!active)return
    const {origin,path,moved,mouse}=active
    drag=null
    cursor.dataset.down='false'
    cursor.style.background='#08111f38'
    try{
      send(path.target,cancel?'pointercancel':'pointerup',0)
      if(cancel)return
      if(mouse)send(path.target,'mouseup',0)
      if(origin instanceof HTMLInputElement&&origin.type==='range')origin.dispatchEvent(new Event('change',{bubbles:true}))
      const end=document.elementFromPoint(x,y)
      const button=origin.closest('button,a,label,[role=button]')
      if(!moved&&origin.isConnected&&end&&(origin.contains(end)||end.contains(origin)||button?.contains(end)))
        send(origin,'click',0)
    }finally{
      path.restore()
      if(!timer)idle()
    }
  }
  function move(dx:number,dy:number,source:InputSource){
    x=Math.min(frame.width-1-(frame.right||0),Math.max(frame.left||0,x+dx))
    y=Math.min(frame.height-frame.bottom-1,Math.max(frame.top,y+dy))
    show(source)
    if(drag&&Math.hypot(x-drag.x,y-drag.y)>7)drag.moved=true
    const target=drag?.path.target||document.elementFromPoint(x,y)
    if(target)send(target,'pointermove',drag?1:0)
    if(drag)range(drag.origin)
  }
  function reset(){release(true);hide()}
  return {
    show,press,release,move,reset,
    resize(){reset();x=frame.width/2;y=frame.height/2},
    dispose(){reset();cursor.remove()}
  }
}

export const inputSource=(value:unknown):InputSource|undefined=>
  value==='touch'||value==='keyboard'||value==='gamepad'?value:undefined

export function playerInput(frame:Frame,wake:()=>void,unlock:()=>unknown,
  connection:(connected:boolean,source:InputSource)=>void=()=>{},hostPad=false,preferred?:InputSource) {
  const pointer=virtualCursor(frame)
  // Browsers expose the same gamepads to every permitted iframe on a page.
  // Let the focused preview own them, including the first frame after mount.
  const embedded=window.self!==window.top
  let enabled=false,focused=!embedded||document.hasFocus(),nativePad=false,padConnected=!!browserPad(),awaitNeutral=!focused
  let source:InputSource=preferred??'touch',preference:InputMode='pointer',mode:InputMode='pointer',engaged=false
  if(preferred&&padConnected)awaitNeutral=true
  // Older hosts without a preference use hardware presence as before. On
  // phones a paired but idle controller must not suppress the touch HUD.
  const available=()=>hostPad||padConnected||nativePad
  const connected=()=>preferred ? source==='gamepad'||(preferred==='gamepad'&&source==='touch') : available()
  let reported=connected(),reportedSource:InputSource=source
  connection(reported,source)
  function report(){
    const current=connected()
    if(reported!==current||reportedSource!==source){
      reported=current;reportedSource=source;connection(current,source)
    }
  }
  let x=0,y=0,stickX=0,stickY=0,moving=0,primary=false,secondary=false,toggle=false
  const edges={primary:false,secondary:false,extra:false,l1:false,r1:false,l2:false,r2:false}, held=new Set<string>()
  const direction:[number,number]=[0,0]
  let extra=false,navX=0,navY=0
  let shoulderMask=0
  function finish(){edges.primary=edges.secondary=edges.extra=false;direction[0]=direction[1]=0;for(const k of shoulders)edges[k]=false}
  const active=()=>enabled&&focused&&!document.hidden&&(!embedded||document.hasFocus())
  function clear(){
    pointer.reset()
    held.clear()
    x=y=stickX=stickY=moving=0
    primary=secondary=toggle=extra=false
    navX=navY=0
    shoulderMask=0
    finish()
  }
  function reset(next:InputSource=preferred??'touch'){
    if(source==='gamepad')awaitNeutral=true
    clear()
    source=next
    engaged=false
    nativePad=false
    mode=preference
    report()
  }
  const input:PlayerInput={
    get source(){return source},get mode(){return mode},
    get engaged(){return engaged},
    get gamepadConnected(){return connected()},
    get gamepadAvailable(){return available()},
    use(next){
      if(next===preference)return
      clear()
      mode=preference=next
      if(source==='gamepad')awaitNeutral=true
    },
    get x(){return mode==='actions'?x:0}, get y(){return mode==='actions'?y:0},
    get primary(){return mode==='actions'&&primary},
    get secondary(){return mode==='actions'&&secondary},
    get extra(){return mode==='actions'&&extra},
    get direction(){return direction},
    get l1(){return mode==='actions'&&!!(shoulderMask&1)},
    get r1(){return mode==='actions'&&!!(shoulderMask&2)},
    get l2(){return mode==='actions'&&!!(shoulderMask&4)},
    get r2(){return mode==='actions'&&!!(shoulderMask&8)},
    pressed:button=>mode==='actions'&&edges[button],
    label:button=>button==='primary'
      ? source==='keyboard'?'Space':connected()?'A':'Tap'
      : button==='secondary' ? source==='keyboard'?'X':connected()?'B':'Hold'
      : button==='extra' ? source==='keyboard'?'F':'X'
      : source==='keyboard'?({l1:'Q',r1:'E',l2:'Z',r2:'C'})[button]:button.toUpperCase()
  }
  function choose(next:InputSource){
    if(next===source)return
    if(source==='gamepad')awaitNeutral=true
    clear()
    source=next
    report()
  }
  function update(dx:number,dy:number,a:boolean,b:boolean,v:boolean,mask:number,f:boolean){
    if(v&&!toggle&&preference==='actions'){
      pointer.reset()
      mode=mode==='pointer'?'actions':'pointer'
      finish()
      if(mode==='pointer')pointer.show(source)
    }
    toggle=v
    const added=mask&~shoulderMask
    shoulderMask=mask
    if(mode==='actions'&&added){
      unlock()
      for(let i=0;i<4;i++)if(added&(1<<i))edges[shoulders[i]]=true
    }
    const magnitude=Math.max(1,Math.hypot(dx,dy))
    const startMove=!(x||y)&&(dx||dy)
    x=dx/magnitude;y=dy/magnitude
    const sx=Math.abs(x)>(navX?.28:.48)?Math.sign(x):0,sy=Math.abs(y)>(navY?.28:.48)?Math.sign(y):0
    if(mode==='actions'&&(sx||sy)&&(navX!==sx||navY!==sy)){
      direction[0]=sx;direction[1]=sy
    }
    navX=sx;navY=sy
    if(mode==='actions'&&f&&!extra){unlock();edges.extra=true}
    extra=f
    if(!x&&!y)moving=0
    const pressed=a&&!primary,released=!a&&primary,alternate=b&&!secondary
    primary=a;secondary=b
    if(pressed||alternate)unlock()
    if(mode==='actions'){
      if(pressed)edges.primary=true
      if(alternate)edges.secondary=true
      return
    }
    if(startMove){
      pointer.move(x*6,y*6,source)
      wake()
    }
    if(alternate)pointer.release(true)
    else if(pressed)pointer.press(source)
    else if(released)pointer.release(false)
  }
  function feed(kind:'keyboard'|'gamepad',code?:string,down?:boolean,ax?:number,ay?:number){
    if(!active()||textField(document.activeElement))return false
    if(code&&!codes.has(code))return false
    if(!down&&source!==kind&&(!ax&&!ay||!!preferred&&Math.hypot(ax||0,ay||0)<.12))return false
    if(kind==='gamepad'&&!nativePad){nativePad=true;report()}
    choose(kind)
    if(down||ax||ay)engaged=true
    if(code){
      if(held.has(code)===down)return true
      if(down)held.add(code);else held.delete(code)
    }
    if(Number.isFinite(ax))stickX=Math.max(-1,Math.min(1,ax!))
    if(Number.isFinite(ay))stickY=Math.max(-1,Math.min(1,ay!))
    const has=(...keys:string[])=>keys.some(k=>held.has(k))
    update(
      +has('KeyD','ArrowRight')- +has('KeyA','ArrowLeft')||stickX,
      +has('KeyS','ArrowDown')- +has('KeyW','ArrowUp')||stickY,
      has('Space','Enter','NumpadEnter','ButtonA'),has('KeyX','ButtonB','Escape'),has('KeyV','ButtonY'),
      +has('KeyQ','ButtonL1') | (+has('KeyE','ButtonR1')<<1) | (+has('KeyZ','ButtonL2')<<2) | (+has('KeyC','ButtonR2')<<3),
      has('KeyF','ButtonX'))
    return true
  }
  function key(e:KeyboardEvent){
    const code=e.code&&e.code!=='Unidentified'?e.code:
      e.key===' '?'Space':/^[wasdfxvqezc]$/i.test(e.key)?'Key'+e.key.toUpperCase():e.key
    // Once the player tabs to a real control, Enter and Space belong to that
    // control until they move the cursor again. Never trap Tab or editing keys.
    if(code==='Tab'&&e.type==='keydown'&&mode==='pointer'){reset();return}
    if(!codes.has(code)||textField(e.target)||e.isComposing)return
    // A modifier may be pressed after movement starts. Still release the
    // original key when it comes up so movement cannot stick.
    if((e.ctrlKey||e.metaKey||e.altKey)&&!(e.type==='keyup'&&held.has(code)))return
    if(mode==='pointer'&&e.target instanceof Element&&e.target.closest('button,a,[role=button]')&&
      source==='touch'&&(code==='Enter'||code==='Space'))return
    if(!e.repeat&&!feed('keyboard',code,e.type==='keydown'))return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  function browserPad():Gamepad|undefined{
    try{
      for(const g of navigator.getGamepads?.()||[])if(g&&g.connected!==false)return g
    }catch{/* Embedders may disable the Gamepad API. Native and keyboard input still work. */}
  }
  function pad(){
    if(!active()||nativePad||textField(document.activeElement))return
    const device=browserPad()
    if(padConnected!==!!device){padConnected=!!device;report()}
    if(!device){
      if(source==='gamepad')reset()
      awaitNeutral=false
      return
    }
    const down=(index:number)=>!!device.buttons[index]?.pressed
    const ax=device.axes[0]||0,ay=device.axes[1]||0
    const length=Math.hypot(ax,ay)
    const gain=length>.18?(Math.min(1,length)-.18)/(.82*length):0
    const dx=+down(15)- +down(14)||ax*gain
    const dy=+down(13)- +down(12)||ay*gain
    const a=down(0)||down(9),b=down(1),v=down(3),f=down(2)
    const mask=+down(4)|(+down(5)<<1)|(+down(6)<<2)|(+down(7)<<3)
    const busy=!!(dx||dy||a||b||v||mask||f)
    if(!busy)awaitNeutral=false
    if(awaitNeutral||(!busy&&source!=='gamepad'))return
    choose('gamepad')
    if(busy)engaged=true
    update(dx,dy,a,b,v,mask,f)
  }
  function connect(){padConnected=true;report();if(active())wake()}
  function disconnect(){
    padConnected=!!browserPad()
    if(source==='gamepad'&&!nativePad)reset()
    report()
    if(padConnected&&active())wake()
  }
  function blur(){focused=false;reset();if(embedded)awaitNeutral=true}
  function focus(){
    focused=!embedded||document.hasFocus()
    if(enabled&&focused){pad();if(padConnected)wake()}
  }
  function visibility(){if(document.hidden)blur();else focus()}
  function touch(e:PointerEvent){
    if(e.pointerId===pointerId||!enabled||document.hidden)return
    if(embedded&&e.isTrusted&&!document.hasFocus())window.focus()
    if(active()&&source!=='touch')reset('touch')
  }
  function editing(e:FocusEvent){if(textField(e.target))reset()}
  const controller=new AbortController()
  const listen={signal:controller.signal,capture:true}
  window.addEventListener('keydown',key,listen)
  window.addEventListener('keyup',key,listen)
  window.addEventListener('pointerdown',touch,listen)
  window.addEventListener('focusin',editing,listen)
  window.addEventListener('gamepadconnected',connect,listen)
  window.addEventListener('gamepaddisconnected',disconnect,listen)
  window.addEventListener('blur',blur,{signal:controller.signal})
  window.addEventListener('focus',focus,{signal:controller.signal})
  document.addEventListener('visibilitychange',visibility,listen)
  return {
    input,
    prefer(next:InputSource){
      if(preferred===next)return
      preferred=next
      reset()
    },
    hostGamepad(connected:boolean){
      hostPad=connected
      if(!hostPad&&nativePad)reset()
      report()
    },
    enable(on:boolean){
      if(enabled===on)return
      enabled=on
      if(!enabled)reset()
      else pad()
    },
    message(p:unknown){
      if(!p||typeof p!=='object'||Array.isArray(p))return false
      const {kind,code,down,x,y}: Record<string,unknown>=Object.fromEntries(Object.entries(p))
      if(kind==='reset'){reset();return true}
      if(kind!=='keyboard'&&kind!=='gamepad')return false
      if(code!==undefined)return typeof code==='string'&&typeof down==='boolean'&&codes.has(code)&&feed(kind,code,down)
      return kind==='gamepad'&&typeof x==='number'&&Number.isFinite(x)&&typeof y==='number'&&Number.isFinite(y)&&feed(kind,undefined,undefined,x,y)
    },
    get driving(){return active()&&((padConnected&&!nativePad)||(mode==='pointer'&&!!(x||y)))},
    step(dt:number){
      if(!active())return
      if(padConnected&&!nativePad)pad()
      if(mode==='pointer'&&(x||y)){
        moving+=dt
        const speed=Math.min(1050,Math.max(460,frame.height))*(.13+.77*Math.min(1,moving*2.4))
        pointer.move(x*dt*speed,y*dt*speed,source)
      }
    },
    finish,
    resize(){clear();pointer.resize()},
    reset,
    dispose(){controller.abort();pointer.dispose()}
  }
}
