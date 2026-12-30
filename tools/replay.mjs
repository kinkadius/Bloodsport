// Local, two-track simulation. Every run gets fresh WebAssembly memory.
// Replay consumes recorded masks with bs_step2. It never runs the offline
// CPU planner or reconstructs its private decisions and seed evolution.
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {bytes,payload,compare,matchSnapshots} from '../tests/packaged.mjs'

const module=new WebAssembly.Module(bytes)
const size=4*payload.match.reduce((n,[,kind])=>n+(kind==='i32'?1:payload.fighter.length),0)
const fixture=new URL('../tests/traces/replay.json',import.meta.url)
const pair=value=>Array.isArray(value)&&value.length===2

export function readReplay(file=fixture) {
  return JSON.parse(readFileSync(file==='-'?0:file,'utf8'))
}

function validate(trace,wasm) {
  if(trace?.format!==1)throw new Error('Incompatible replay format')
  for(const [key,value] of Object.entries(payload.versions)) {
    if(trace.versions?.[key]!==value)throw new Error('Incompatible replay '+key+' version')
  }
  const {fighters,arts,mode,distance,seed}=trace.setup??{}
  if(!pair(fighters)||!pair(arts)||![1,2,3,4].includes(mode)||
    !Number.isInteger(distance)||distance<0||distance>2147483647||
    !Number.isInteger(seed)||seed< -2147483648||seed>2147483647)
    throw new Error('Invalid replay setup')
  const seats=[0,1].map(i=>{
    const id=fighters[i]
    const index=payload.roster.findIndex(f=>f.id===id)
    if(index<0)throw new Error('Unknown fighter '+id)
    const art=arts[i]
    if(!Number.isInteger(art)||art<0||(art!==0&&!payload.roster[index].arts[art]))
      throw new Error('Invalid art for '+id)
    return index
  })
  // Blood also accepts the internal signals supplied by a recorded CPU or
  // Practice dummy. These masks never pass through player device bindings.
  const valid=mask=>Number.isInteger(mask)&&wasm.bs_clean(mask)===mask
  if(!Array.isArray(trace.pairs))throw new Error('Missing replay pairs')
  for(const [tick,masks] of trace.pairs.entries()) {
    if(!pair(masks)||!valid(masks[0])||!valid(masks[1]))
      throw new Error('Invalid replay pair at tick '+tick)
  }
  return seats
}

// A restored run returns the suffix, including the restored boundary itself.
// Input N always lives at pairs[N], even when the action clock is frozen.
export function runReplay(trace,checkpoint) {
  const wasm=new WebAssembly.Instance(module).exports
  wasm.__wasm_call_ctors?.()
  const seats=validate(trace,wasm)
  const {arts,mode,distance,seed}=trace.setup
  const ptr=wasm.blood_alloc(size,16)
  const {save,restore}=matchSnapshots(payload,wasm,ptr)
  if(checkpoint===undefined) {
    wasm.bs_pair(ptr,...seats,mode,distance)
    wasm.bs_arts(ptr,...arts)
    const initial=save()
    if(initial.state.seed!==seed) {
      initial.state.seed=seed
      restore(initial)
    }
  } else {
    restore(checkpoint)
    const {p,cpu,practice,seed:loaded}=checkpoint.state
    if(checkpoint.tick>trace.pairs.length||loaded!==seed||practice!==mode-1||
       p.id!==seats[0]||cpu.id!==seats[1]||p.art!==arts[0]||cpu.art!==arts[1])
      throw new Error('Replay checkpoint does not match setup or duration')
  }
  const frames=[save()]
  for(let tick=frames[0].tick;tick<trace.pairs.length;tick++) {
    wasm.bs_step2(ptr,...trace.pairs[tick])
    const next=save()
    if(next.tick!==tick+1)throw new Error('Replay did not consume tick '+tick)
    frames.push(next)
  }
  return frames
}

// Compare named fields in ABI order. Report both the causal input tick and
// the post-step checkpoint. A difference at reset has no preceding input.
export function firstDivergence(trace,expected,actual,other=trace) {
  const start=expected[0]?.tick
  if(!expected.length||expected.length!==actual.length||
     start+expected.length!==trace.pairs.length+1||trace.pairs.length!==other.pairs.length)
    throw new Error('Replay lengths do not match')
  for(let i=0;i<expected.length;i++) {
    const diff=compare(expected[i],actual[i])
    if(!diff)continue
    const {tick:checkpoint,...values}=diff
    const tick=checkpoint===0?null:checkpoint-1
    const inputs=n=>({tick:n,expected:trace.pairs[n],actual:other.pairs[n]})
    const previous=[]
    if(tick!==null)for(let n=Math.max(0,tick-9);n<tick;n++)previous.push(inputs(n))
    // Keep the shortest prefix reproducing this mismatch from a fresh reset.
    const prefix=t=>({...t,pairs:t.pairs.slice(0,checkpoint)})
    const reproduction={expected:prefix(trace),actual:prefix(other)}
    // The compared suffix can begin in a different state even when both
    // input prefixes are identical. Replay it against the clean reference.
    if(start>0)reproduction.restore=actual[0]
    return {tick,checkpoint,...values,versions:trace.versions,seed:trace.setup.seed,
      previous,inputs:tick===null?null:inputs(tick),
      reproduction}
  }
  return null
}

function recordings(args) {
  if(args.length>2||(args[0]==='--repro'&&args.length!==2))
    throw new Error('Usage: node tools/replay.mjs [expected.json [actual.json]] | --repro report.json')
  if(args[0]==='--repro') {
    const {expected,actual,restore}=readReplay(args[1])?.reproduction??{}
    if(!expected||!actual)throw new Error('Missing replay reproduction')
    return [expected,actual,restore]
  }
  const expected=readReplay(args[0])
  return [expected,args[1]?readReplay(args[1]):expected]
}

function main(args) {
  const [expected,actual,restore]=recordings(args)
  const clean=runReplay(expected)
  let diff=firstDivergence(expected,clean.slice(restore?.tick??0),runReplay(actual,restore),actual)
  const freeze=clean.findIndex(frame=>frame.state.freeze>0)
  const resume=restore?.tick??(freeze>0?freeze:Math.floor(clean.length/2))
  if(!diff&&!restore&&resume) {
    const saved=JSON.parse(JSON.stringify(clean[resume]))
    diff=firstDivergence(expected,clean.slice(resume),runReplay(expected,saved))
  }
  console.log(JSON.stringify(diff??{matched:true,versions:expected.versions,
    ticks:expected.pairs.length,restoredAt:resume}))
  if(diff)process.exitCode=1
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) }
  catch(error) { console.error(error.message); process.exitCode=2 }
}
