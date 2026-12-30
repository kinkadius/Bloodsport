import {matchSnapshots} from '../snapshots.js'
import {eventTimeline} from '../events.js'

// FNV-1a on each Match i32, low byte first. Diagnostic only. Never include
// protocol state, allocation addresses or local cell metadata in peer checks.
export function checksum(words) {
  let hash=0x811c9dc5
  for(let i=0;i<words.length;i++) {
    const word=words[i]
    for(let shift=0;shift<32;shift+=8)
      hash=Math.imul(hash^((word>>>shift)&255),0x01000193)
  }
  return hash>>>0
}

// One machine per session. The caller supplies the module and ABI from one
// package and owns prediction, pacing and the contiguous confirmation boundary.
export function createRollback({module,payload,initial,capacity}) {
  if(!Number.isInteger(capacity)||capacity<1||capacity>0x7fffffff)
    throw new RangeError('Invalid rollback capacity')
  const {match,fighter,versions}=payload
  const abi=structuredClone({match,fighter,versions})
  const fields=match.flatMap(([name,kind])=>
    kind==='i32'?[name]:fighter.map(key=>name+'.'+key))
  const tick=fields.indexOf('sim_tick'),phase=fields.indexOf('phase')
  if(tick<0||phase<0)throw new Error('Invalid Match layout')
  const blood=new WebAssembly.Instance(module).exports
  blood.__wasm_call_ctors?.()
  const ptr=blood.blood_alloc(fields.length*4,16)
  const words=()=>new Int32Array(blood.memory.buffer,ptr,fields.length)
  const {save:snapshot,restore}=matchSnapshots(abi,blood,ptr)
  restore(initial)
  if(initial.tick!==0||![1,2].includes(initial.state.phase))
    throw new Error('Expected active snapshot at tick zero')

  // Cell format, snapshot format, package, layout and session. The random
  // owner tag is local to this instance and never enters Blood or the wire.
  const tag=value=>checksum(new TextEncoder().encode(JSON.stringify(value)))
  const header=Int32Array.of(1,initial.format,tag([versions.build,versions.rules,versions.data]),
    tag([match,fighter]),...crypto.getRandomValues(new Int32Array(4)))
  const offset=header.length+2 // protocol frame and pre-step Match checksum
  const saved=new Map(),pending=new Map(),timeline=eventTimeline()
  let next=0,confirmed=-1

  // GGRS owns the copy. Keep only the checksum of each issued cell, including
  // repeated saves during a stall. Never return a view into Blood memory.
  function save(frame) {
    if(frame!==next)throw new Error('Unexpected save frame')
    const cell=new Int32Array(offset+fields.length)
    const view=words(),sum=checksum(view)
    cell.set(header)
    cell[header.length]=frame
    cell[header.length+1]=sum
    cell.set(view,offset)
    saved.set(frame,sum)
    return cell
  }

  function load(frame,cell) {
    if(!Number.isInteger(frame)||frame<=confirmed||frame>next||!saved.has(frame))
      throw new Error('Unavailable rollback frame')
    if(!(cell instanceof Int32Array)||cell.length!==offset+fields.length||
       header.some((word,i)=>cell[i]!==word)||cell[header.length]!==frame)
      throw new Error('Incompatible rollback cell')
    // The Rust slice is borrowed for this call only. Validate the entire
    // checkpoint before changing either the live match or pending outputs.
    const source=cell.subarray(offset),sum=saved.get(frame)
    if((cell[header.length+1]>>>0)!==sum||checksum(source)!==sum||
       (source[tick]!==frame&&!(source[phase]===3&&source[tick]<frame)))
      throw new Error('Invalid rollback checkpoint')
    words().set(source)
    for(const n of saved.keys())if(n>frame)saved.delete(n)
    for(const n of pending.keys())if(n>=frame)pending.delete(n)
    next=frame
  }

  // Absolute directions, six attacks and the one-sample interruption bit.
  // Reject CPU shortcuts and contradictory directions at the boundary.
  function valid(mask) {
    return Number.isInteger(mask)&&mask>=0&&mask<=0xffff&&
      !(mask&~0x7c3f)&&blood.bs_clean(mask)===mask
  }
  function advance(p1,p2,predicted) {
    if(!valid(p1)||!valid(p2)||typeof predicted!=='boolean')
      throw new RangeError('Invalid rollback input')
    if(next-confirmed-1>=capacity||next===0x7fffffff)
      throw new RangeError('Rollback window exhausted')
    // A predicted finish may still be withdrawn. Drain protocol frames but
    // leave Blood and the last result untouched until a correction or seal.
    if(words()[phase]!==3) {
      blood.bs_step2(ptr,p1,p2)
      const after=snapshot()
      if(after.tick!==next+1)throw new Error('Blood did not consume the input pair')
      pending.set(next,{tick:next,inputs:[p1,p2],snapshot:after,checksum:checksum(words())})
    }
    next++
  }

  function confirm(through) {
    if(!Number.isInteger(through)||through<confirmed||through>=next)
      throw new RangeError('Invalid confirmation frame')
    const rows=[]
    for(const [n,row] of pending) {
      if(n>through)break
      timeline.record(row.snapshot.state)
      rows.push({...row,events:timeline.confirm(n)})
      pending.delete(n)
    }
    for(const n of saved.keys())if(n<=through)saved.delete(n)
    confirmed=through
    return rows
  }

  return {save,load,advance,confirm,snapshot,frame:()=>next,capacity:()=>capacity,
    currentChecksum:()=>checksum(words())}
}
