import type { API, PlayerInput } from './types.mts'

type Command = () => void
type Controls = {
  hint?: string | (() => string)
  a?: Command; b?: Command; x?: Command
  l?: Command; r?: Command; lt?: Command; rt?: Command
  move?: (dx:number,dy:number) => void
  drive?: (input:PlayerInput,dt:number) => void
  leave?: Command
}

// Use once per game, then call the returned function from tick(dt).
// Buttons fire on an edge. Only directions auto-repeat. Use drive for analog
// motion and charge/release mechanics, move for discrete spatial decisions.
export function actionPad(api:API, controls:Controls) {
  const p=api.input
  p?.use('actions')
  let held=0, was='', priorHint='', age=0, guide:HTMLDivElement|undefined
  let driving=false
  return (dt:number) => {
    const active=p&&p.mode==='actions'&&api.mode==='play'
    const engaged=active&&p.source!=='touch'&&p.engaged!==false
    if(driving&&!engaged){controls.leave?.();held=0}
    driving=engaged
    if(!active || (p.source==='touch'&&!p.gamepadConnected)){
      if(was){was='';held=0;guide?.remove();guide=undefined}
      return
    }
    const source=p.source==='touch'?'gamepad':p.source
    const hint=(typeof controls.hint==='function'?controls.hint():controls.hint)||''
    if(was!==source || hint!==priorHint){
      guide?.remove();guide=undefined;held=0;was=source;priorHint=hint
      if(hint){
        guide=document.createElement('div')
        guide.dataset.padGuide=''
        guide.textContent=p.source==='keyboard'
          ?hint.replace(/\b(A|B|X|L1|R1|L2|R2)\b/g,k=>({A:'Space',B:'X',X:'F',L1:'Q',R1:'E',L2:'Z',R2:'C'})[k]!)
          :hint
        guide.style.cssText='position:fixed;pointer-events:none;z-index:2147483645;bottom:calc(var(--bottom,0px) + 6px);left:50%;transform:translateX(-50%);width:max-content;max-width:92vw;color:#fff;background:rgba(20,16,31,.9);font:600 clamp(11px,2.6vmin,14px)/1.4 system-ui;text-align:center;letter-spacing:.01em;border-radius:10px;padding:4px 10px;box-shadow:0 2px 8px #0004'
        api.root.append(guide);age=3.5
      }
    }
    if(guide && (age-=dt)<=0){guide.remove();guide=undefined}
    // Present the controller hint on arrival without driving the game,
    // focusing any menus or displacing direct touch input.
    if(!engaged)return
    if(controls.move){
      let [x,y]=p.direction||[0,0]
      if(x||y)held=.34
      else if(Math.max(Math.abs(p.x),Math.abs(p.y))<.4)held=0
      else if((held-=dt)<=0){x=Math.sign(p.x);y=Math.sign(p.y);held=.115}
      if(x||y){
        if(x&&y){if(Math.abs(p.x)>=Math.abs(p.y))y=0;else x=0}
        controls.move(x,y)
      }
    }
    controls.drive?.(p,dt)
    if(p.pressed('l1'))controls.l?.()
    if(p.pressed('r1'))controls.r?.()
    if(p.pressed('l2'))controls.lt?.()
    if(p.pressed('r2'))controls.rt?.()
    if(p.pressed('secondary'))controls.b?.()
    else if(p.pressed('extra'))controls.x?.()
    else if(p.pressed('primary'))controls.a?.()
  }
}

type Menu = Controls & {
  scope?:()=>Element|null
  targets?:string
  first?:string|(()=>Element|null)
  select?:(el:HTMLElement)=>void
  activate?:(el:HTMLElement)=>void
  adjust?:(el:HTMLElement,dx:number,dy:number)=>boolean
}

// Move between real controls. L1/R1 also traverse in document order, so every
// control is reachable in irregular layouts and scrollable inventories.
export function padMenu(api:API, options:Menu={}) {
  let node:HTMLElement|undefined, id='', index=0, last:Element|null=null
  const style=document.createElement('style')
  style.textContent='[data-river-focus]{outline:3px solid #67e8f9!important;outline-offset:-2px!important;box-shadow:0 0 0 2px #0d0a18,0 0 0 5px rgba(56,189,248,.34)!important;z-index:4}'
  api.root.append(style)
  const clear=()=>{node?.removeAttribute('data-river-focus');node=undefined}
  const mark=(el:HTMLElement|undefined,idx:number)=>{
    if(el===node)return
    clear()
    if(!el)return
    node=el;id=el.id;index=idx
    el.dataset.riverFocus=''
    el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
    options.select?.(el)
  }
  const scope=()=>options.scope?options.scope():api.root
  function choices(){
    const root=scope()
    if(!root){clear();last=null;return []}
    const items=[...root.querySelectorAll<HTMLElement>(options.targets||'button')].filter(el=>
      !el.matches(':disabled,[aria-disabled=true]')&&!el.closest('[hidden],[inert],[aria-hidden=true]')&&
      !!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
    if(!node||!items.includes(node)||last!==root){
      const first=typeof options.first==='function'?options.first():options.first?root.querySelector(options.first):null
      const saved=last===root&&id?items.find(t=>t.id===id):undefined
      const fallback=last===root&&node?items[index]:first
      const el=saved||items.find(t=>t===fallback)||items[0]
      mark(el,items.indexOf(el))
    }
    last=root
    return items
  }
  function cycle(delta:number){
    const items=choices()
    if(!node||!items.length)return
    const next=(items.indexOf(node)+delta+items.length)%items.length
    mark(items[next],next)
  }
  function move(x:number,y:number){
    const items=choices()
    if(!node||options.adjust?.(node,x,y))return
    const from=node.getBoundingClientRect()
    let next=-1,best=Infinity
    items.forEach((el,i)=>{
      const r=el.getBoundingClientRect()
      const dx=r.left-from.left+(r.width-from.width)/2,dy=r.top-from.top+(r.height-from.height)/2
      const ahead=x*dx+y*dy,side=Math.abs(x*dy-y*dx)
      if(ahead<=2)return
      const gap=Math.max(0,side-(x?r.height+from.height:r.width+from.width)/2)
      const cost=ahead+.45*side+gap*3+gap*gap/ahead
      if(cost<best){best=cost;next=i}
    })
    if(next>=0)mark(items[next],next)
  }
  return actionPad(api,{
    hint:'✚ Move   A Choose   L1 / R1 Cycle',move,
    l:()=>cycle(-1),r:()=>cycle(1),
    a(){choices();if(node){if(options.activate)options.activate(node);else node.click()}},
    ...options,
    drive(p,dt){
      if(!node||!node.isConnected||last!==scope()||node.matches(':disabled')||node.closest('[hidden],[inert]'))choices()
      options.drive?.(p,dt)
    },
    leave(){clear();last=null;id='';options.leave?.()}
  })
}
