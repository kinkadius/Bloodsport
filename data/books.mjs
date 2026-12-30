// Package IDs are persistent. Numeric handles are local to the generated build.
// Reserve explicit fixture slots first. Other packages are sorted by stable ID.
import {readFileSync, readdirSync, lstatSync} from 'node:fs'
import {decode} from './records.mjs'

const root = new URL('../characters/', import.meta.url)
export function local(folder,file) {
  const url=new URL(file,folder)
  if(!lstatSync(url).isFile())throw Error('Expected regular package file '+url.pathname)
  return readFileSync(url)
}
const example=decode(readFileSync(new URL('examples.json',import.meta.url),'utf8'))
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0
export function discover(base=root) {
  const ids=new Set([example.fighters[0].id])
  const folders=readdirSync(base,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.name.startsWith('.'))
  const items=folders.map(({name})=>{
    if(!/^[a-z][a-z0-9_]*$/.test(name))throw Error('Invalid package folder '+name)
    const folder=new URL(name+'/',base)
    const manifest=JSON.parse(local(folder,'manifest.json'))
    const {id,version,playable,artStatus,slot,trial='',spacing=188,drillAgainst=null}=manifest
    for(const key of Object.keys(manifest))if(!['id','version','slot','playable','artStatus','trial','spacing','drillAgainst'].includes(key))
      throw Error('Unexpected manifest field '+key)
    if(ids.has(id))throw Error('Duplicate fighter ID '+id)
    if(name!==id || version!==1 || typeof playable!=='boolean' ||
      !['candidate','prototype','approved'].includes(artStatus) || typeof trial!=='string' ||
      (slot!==undefined && (!Number.isSafeInteger(slot) || slot<0 || slot>=folders.length)) ||
      (drillAgainst!==null && typeof drillAgainst!=='string') || !Number.isSafeInteger(spacing) || spacing<80 || spacing>1000)
      throw Error('Invalid manifest for '+name)
    ids.add(id)
    const data=decode(local(folder,'moves.json').toString())
    const [fighter]=data.fighters
    if(data.fighters.length!==1 || fighter.id!==id)throw Error('Fighter ID mismatch in '+id)
    return {id,slot,playable,artStatus,trial,spacing,drillAgainst,data}
  })
  const slots=Array(items.length).fill(null)
  const rest=[]
  for(const p of items.sort(byId)){
    if(p.drillAgainst && !items.some(other=>other.id===p.drillAgainst))throw Error('Unknown drill opponent '+p.drillAgainst)
    if(p.slot===undefined){rest.push(p);continue}
    if(slots[p.slot])throw Error('Duplicate roster slot '+p.slot)
    slots[p.slot]=p
  }
  const sorted=slots.map(p=>p??rest.shift())
  // Book 1 is synthetic. The rest follow the roster in every consumer.
  const books=[example,...sorted.map(p=>p.data)]
  const roster=sorted.map((p,index)=>{
    const {name,health,meterCapacity}=p.data.fighters[0]
    const arts=p.data.moves.filter(m=>m.mechanics?.super).map(({id,name,input,resources,mechanics})=>{
      const {cost}=resources, {stocks}=mechanics
      return {id,name,command:input.command,cost,stocks,capacity:cost*stocks}
    })
    const prices=p.data.moves.filter(m=>m.mechanics?.ex).map(m=>m.resources.cost)
    const exCost=prices.length ? Math.min(...prices) : 0
    return {id:p.id,book:index+2,name,health,meterCapacity,arts,exCost,playable:p.playable,
      artStatus:p.artStatus,trial:p.trial,spacing:p.spacing,drillAgainst:p.drillAgainst}
  })
  if(!roster.some(f=>f.playable))throw Error('No playable packages')
  const kitIds=['',...books.map(b=>b.fighters[0].id)]
  const records=[null,...books.flatMap(b=>b.moves)]
  return {books,roster,kitIds,records}
}
export const {books,roster,kitIds,records}=discover()
