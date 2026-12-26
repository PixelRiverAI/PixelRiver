// Portable editor operations. No engine, DOM, host transport or project dependency.
export type RiverAsset = {
  kind:'image'|'sprite'|'tileset'|'audio'|'model'|'font'
  width?:number; height?:number; frames?:number; fps?:number
  tileWidth?:number; tileHeight?:number; animations?:string[]; durationMs?:number
}
export type RiverTool = {id:string; label:string}
export type RiverValue = string|number|boolean
export type RiverChanges = Record<string,RiverValue>
export type RiverField = {
  type:string; value:RiverValue; min?:number; max?:number; step?:number
  options?:string[]; asset?:RiverAsset
}
export type RiverObject = {
  id:string; label:string; kind?:string; visible?:boolean; layer?:number
  fields:Record<string,RiverField>; tools?:RiverTool[]
}
export type RiverHit = {id:string; x:number; y:number; w:number; h:number; layer?:number}
export type RiverQuery = {
  scope?:'frame'|'all'; sort?:'distance'|'label'|'layer'
  x?:number; y?:number; kind?:string; text?:string; offset?:number; limit?:number
}
export type RiverItem = {id:string; visible:boolean; hit?:RiverHit; distance?:number; layer?:number}
export type RiverViewport = {width:number; height:number}
export type RiverBounds = (id:string)=>RiverHit|undefined

function plain(v:unknown):v is Record<string,unknown> {
  return typeof v==='object' && v!==null && !Array.isArray(v) &&
    (Object.getPrototypeOf(v)===Object.prototype || Object.getPrototypeOf(v)===null)
}
function id(v:unknown):v is string {
  return typeof v==='string' && /^[A-Za-z0-9_.-]{1,160}$/.test(v) &&
    !['__proto__','constructor','prototype'].includes(v)
}
function label(v:unknown):v is string {
  return typeof v==='string' && v.length<=128 && !!v.trim() && !/[<>\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v)
}
function integer(v:unknown,min:number,max:number):v is number {
  return typeof v==='number' && Number.isInteger(v) && v>=min && v<=max
}
function finite(v:unknown):v is number { return typeof v==='number' && Number.isFinite(v) }

const media = {
  image:['png','webp'], sprite:['png','webp'], tileset:['png','webp'],
  audio:['mp3','wav','ogg'], model:['glb'], font:['woff2']
}
const limits = {width:8192,height:8192,tileWidth:8192,tileHeight:8192,frames:4096,fps:240,durationMs:3600000}
function assetShape(v:unknown,slot:boolean):v is RiverAsset {
  if(!plain(v)||typeof v.kind!=='string'||!Object.hasOwn(media,v.kind))return false
  if(slot&&Object.keys(v).some(k=>!Object.hasOwn(limits,k)&&k!=='animations'&&k!=='kind'))return false
  for(const [k,max] of Object.entries(limits))if(Object.hasOwn(v,k)&&!integer(v[k],1,max))return false
  if(finite(v.width)&&finite(v.height)&&v.width*v.height>24000000)return false
  const clips=v.animations
  return !Object.hasOwn(v,'animations') || (Array.isArray(clips)&&clips.length<=128&&
    clips.every(label)&&new Set(clips).size===clips.length)
}
export function riverAssetSlot(slot:unknown):slot is RiverAsset { return assetShape(slot,true) }

/** Check declared media constraints only. The host verifies the files, license and credit separately. */
export function riverAssetFits(slot:unknown,asset:unknown):boolean {
  if(!riverAssetSlot(slot)||!assetShape(asset,false)||asset.kind!==slot.kind)return false
  for(const key of Object.keys(limits) as (keyof typeof limits)[]){
    if(slot[key]!==undefined && slot[key]!==asset[key])return false
  }
  return !slot.animations || slot.animations.every(name=>asset.animations?.includes(name))
}
/** A feed import additionally requires explicit permission to redistribute. */
export function riverAssetCompatible(slot:unknown,asset:unknown):boolean {
  return plain(asset)&&asset.redistribute===true&&riverAssetFits(slot,asset)
}
export function riverAssetPath(slot:unknown,path:unknown):path is string {
  if(!riverAssetSlot(slot)||typeof path!=='string')return false
  if(path==='')return true
  const match=/^assets\/river\/[0-9a-f]{64}\.([a-z0-9]+)$/.exec(path)
  return !!match && media[slot.kind].includes(match[1])
}
export function riverTools(object:{tools?:unknown}):RiverTool[] {
  const tools=object.tools
  if(tools===undefined)return []
  if(!Array.isArray(tools)||tools.length>64)throw Error('Invalid tool list')
  const seen=new Set<string>()
  return tools.map(tool=>{
    if(!plain(tool)||Object.keys(tool).length!==2||!id(tool.id)||!label(tool.label)||seen.has(tool.id))
      throw Error('Invalid or repeated tool')
    seen.add(tool.id)
    return {id:tool.id,label:tool.label}
  })
}

/** Scalars retain their declaring game's units. No string coercion or implicit rounding. */
export function riverValue(f:RiverField,v:unknown):v is RiverValue {
  if(!f||typeof f!=='object')return false
  if(f.asset!==undefined&&(f.type!=='text'||!riverAssetPath(f.asset,v)))return false
  if(f.type==='number'){
    if(!finite(v)||(f.min!==undefined&&(!finite(f.min)||v<f.min))||
      (f.max!==undefined&&(!finite(f.max)||v>f.max)))return false
    if(f.step===undefined)return true
    const steps=(v-(f.min??0))/f.step
    return finite(f.step)&&f.step>0&&Math.abs(steps-Math.round(steps))<.001
  }
  if(f.type==='boolean')return typeof v==='boolean'
  if(typeof v!=='string')return false
  if(f.type==='enum')return Array.isArray(f.options)&&f.options.includes(v)
  if(f.type==='color')return /^#[0-9a-f]{6}$/i.test(v)
  return f.type==='text' && (f.max===undefined || integer(f.max,0,Number.MAX_SAFE_INTEGER)) &&
    v.length<=(f.max??250)
}
/** A proposal never writes the object or its values. Revalidate on commit against the live object. */
export function riverProposal(object:RiverObject,input:unknown) {
  if(!object||!id(object.id)||!plain(object.fields)||!plain(input))throw Error('Invalid proposal')
  const keys=Object.keys(input)
  if(!keys.length||keys.length>500)throw Error('Propose 1 to 500 fields')
  const before:RiverChanges={}, changes:RiverChanges={}
  for(const key of keys){
    const f=object.fields[key],v=input[key]
    if(!id(key)||!Object.hasOwn(object.fields,key)||!riverValue(f,v)||!riverValue(f,f.value))
      throw Error('Unsupported value for '+object.id+'.'+key)
    before[key]=f.value
    changes[key]=v
  }
  return {id:object.id,before,changes}
}

const criteria=['scope','sort','x','y','kind','text'] as const
function parameters(q:RiverQuery,view:RiverViewport) {
  if(!plain(q)||Object.keys(q).some(k=>![...criteria,'offset','limit'].includes(k)))
    throw Error('Invalid query')
  const {scope='all',sort='label',x=view.width/2,y=view.height/2,kind='',text='',offset=0,limit=100}=q
  if((scope!=='all'&&scope!=='frame')||(sort!=='label'&&sort!=='layer'&&sort!=='distance')||
    !finite(x)||!finite(y)||typeof kind!=='string'||kind.length>160||typeof text!=='string'||text.length>250||
    !integer(offset,0,5000)||!integer(limit,1,500))throw Error('Invalid query parameters')
  return {scope,sort,x,y,kind,text:text.trim().toLowerCase(),offset,limit}
}
function projected(bounds:RiverBounds|undefined,key:string):RiverHit|undefined {
  try {
    const b=bounds?.(key)
    if(!b||b.id!==key)return
    const {x,y,w,h,layer}=b
    if([x,y,w,h,x+w,y+h].every(finite)&&w>0&&h>0)
      return {id:key,x,y,w,h,...(finite(layer)&&{layer})}
  } catch { /* A missing projection affects only this object. */ }
}
const compare=(a:string,b:string)=>a===b?0:a<b?-1:1

/** Project at most once per candidate. Retain only copied rows for further pages of this query. */
export function riverQuerySnapshot(objects:RiverObject[],request:RiverQuery,viewport:RiverViewport,bounds?:RiverBounds) {
  const {width,height}=viewport
  if(!finite(width)||!finite(height)||width<=0||height<=0)throw Error('Invalid query viewport')
  const view={width,height}
  const params=parameters(request,view)
  const {scope,sort,x,y,kind,text}=params
  if(!Array.isArray(objects)||objects.length>5000)throw Error('Invalid query registry')
  const registry=new Map<string,RiverObject>()
  for(const o of objects){
    if(!o||!id(o.id)||registry.has(o.id)||typeof o.label!=='string')throw Error('Invalid query object')
    registry.set(o.id,o)
  }
  const rows:{name:string;item:RiverItem}[]=[]
  for(const o of objects){
    if(kind&&o.kind!==kind)continue
    const name=o.label.toLowerCase()
    if(text&&![name,o.id.toLowerCase(),(o.kind??'').toLowerCase()].some(s=>s.includes(text)))continue
    const fields=o.fields
    const ref=fields.layer?.value
    const parent=typeof ref==='string'?registry.get(ref):undefined
    const hidden=o.visible===false||fields.enabled?.value===false||fields.visible?.value===false||
      parent?.visible===false||parent?.fields.visible?.value===false
    const hit=hidden?undefined:projected(bounds,o.id)
    const visible=!!hit&&hit.x<width&&hit.y<height&&hit.x+hit.w>0&&hit.y+hit.h>0
    if(scope==='frame'&&!visible)continue
    const layer=[hit?.layer,o.layer,fields.depth?.value,ref,parent?.layer,parent?.fields.depth?.value].find(finite)
    const distance=hit?Math.hypot(hit.x+hit.w/2-x,hit.y+hit.h/2-y):undefined
    rows.push({name,item:{id:o.id,visible,...(hit&&{hit}),...(finite(distance)&&{distance}),...(finite(layer)&&{layer})}})
  }
  rows.sort((a,b)=>{
    const order=sort==='distance'?(a.item.distance??Infinity)-(b.item.distance??Infinity):
      sort==='layer'?(b.item.layer??-Infinity)-(a.item.layer??-Infinity):0
    return order||compare(a.name,b.name)||compare(a.item.id,b.item.id)
  })
  return (page:RiverQuery={})=>{
    const next=parameters({...params,...page},view)
    if(criteria.some(k=>params[k]!==next[k]))throw Error('This page belongs to a different query')
    const items=rows.slice(next.offset,next.offset+next.limit).map(({item})=>
      ({...item,...(item.hit&&{hit:{...item.hit}})}))
    return {total:rows.length,items}
  }
}
export function riverQuery(objects:RiverObject[],request:RiverQuery,viewport:RiverViewport,bounds?:RiverBounds) {
  return riverQuerySnapshot(objects,request,viewport,bounds)()
}
