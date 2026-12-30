// Drive the adapter directly against the packaged Blood module. The browser
// tests separately exercise the Rust bindings, GGRS and its prediction policy.
import assert from 'node:assert/strict'
import {bytes,payload} from '../packaged.mjs'
import {readReplay,runReplay} from '../../tools/replay.mjs'
import {delayedMatch} from '../forced-rollback.mjs'
import {eventTimeline} from '../../src/events.js'
import {createRollback,checksum} from '../../src/netcode/rollback.js'

const module=new WebAssembly.Module(bytes)
const sample=readReplay(),[initial]=runReplay({...sample,pairs:[]})
const start=(options={})=>createRollback({module,payload,initial,capacity:2,...options})
const fields=payload.match.flatMap(([key,type])=>
  type==='i32'?[[key]]:payload.fighter.map(name=>[key,name]))

// Serialize the named reference independently of the adapter's memory view.
function referenceSum({state}) {
  const buffer=Buffer.alloc(fields.length*4)
  fields.forEach(([key,name],i)=>buffer.writeInt32LE(name?state[key][name]:state[key],i*4))
  let hash=2166136261
  for(const byte of buffer)hash=Math.imul(hash^byte,16777619)
  return hash>>>0
}

function invalidStart(edit,reason) {
  const copy=structuredClone(initial)
  edit(copy)
  assert.throws(()=>start({initial:copy}),reason)
}
for(const key of ['build','rules','data'])
  invalidStart(s=>s.versions[key]+='-other',new RegExp(key+' version'))
invalidStart(s=>s.format++,/format/)
invalidStart(s=>s.tick++,/tick/)
invalidStart(s=>s.tick=s.state.sim_tick=1,/tick zero/)
invalidStart(s=>s.state.phase=0,/active/)
invalidStart(s=>delete s.state.p.history_8,/snapshot p/)
invalidStart(s=>s.state.event_7=2**31,/event_7/)
for(const capacity of [0,-1,1.5,2**31,NaN])
  assert.throws(()=>start({capacity}),/capacity/)

const machine=start()
assert.equal(machine.capacity(),2)
const zero=machine.save(0)
assert.equal(machine.currentChecksum(),referenceSum(initial))
assert.deepEqual(machine.save(0),zero)
machine.load(0,zero.slice())
assert.deepEqual(machine.confirm(-1),[])
for(const mask of [-1,0.5,null,NaN,Infinity,3,12,64,128,256,512,32768,65536,2**32]) {
  assert.throws(()=>machine.advance(mask,0,false),/input/)
  assert.throws(()=>machine.advance(0,mask,true),/input/)
}
assert.throws(()=>machine.advance(0,0,1),/input/)
assert.deepEqual(machine.snapshot(),initial)
machine.advance(...sample.pairs[0],true)
const stale=machine.save(1)
machine.advance(1024,16,false)
const atLimit=machine.snapshot()
assert.equal(machine.capacity(),2)
assert.deepEqual(machine.save(2),machine.save(2))
assert.throws(()=>machine.advance(0,0,false),/window/)
assert.throws(()=>machine.save(1),/save frame/)
for(const n of [-1,0.5,3,NaN])assert.throws(()=>machine.load(n,zero),/frame/)
for(const n of [-2,0.5,2,NaN])assert.throws(()=>machine.confirm(n),/confirmation/)

// Every word, including the header, both input histories and the last event.
// The correct frame and an internally consistent checksum alone cannot give
// a foreign, stale or rewritten cell ownership of this machine.
const foreign=start().save(0)
for(const bad of [foreign,null,[...zero],new Uint32Array(zero),zero.slice(1),
  new Int32Array(zero.length+1),stale])assert.throws(()=>machine.load(0,bad),/cell/)
for(let i=0;i<zero.length;i++) {
  const bad=zero.slice()
  bad[i]^=1
  assert.throws(()=>machine.load(0,bad),/cell|checkpoint/)
}
const forged=zero.slice(),offset=zero.length-fields.length
forged[forged.length-1]++
forged[offset-1]=checksum(forged.subarray(offset))
assert.throws(()=>machine.load(0,forged),/checkpoint/)
assert.equal(machine.frame(),2)
assert.deepEqual(machine.snapshot(),atLimit)

machine.load(0,zero)
zero.fill(0)
assert.deepEqual(machine.snapshot(),initial)
machine.advance(0,0,false)
assert.throws(()=>machine.load(1,stale),/frame/)
const replacement=machine.save(1)
assert.throws(()=>machine.load(1,stale),/checkpoint/)
machine.advance(16,32,true)
assert.throws(()=>machine.load(0,replacement),/cell/)
const [sealed]=machine.confirm(0)
assert.deepEqual(sealed.inputs,[0,0])
assert.deepEqual(machine.confirm(0),[])
assert.throws(()=>machine.confirm(-1),/confirmation/)
assert.throws(()=>machine.load(0,foreign),/frame/)
sealed.snapshot.state.p.hp=0
machine.load(1,replacement)
assert.ok(machine.snapshot().state.p.hp>0)
machine.advance(0,0,false)
assert.deepEqual(machine.confirm(1).map(row=>row.inputs),[[0,0]])
assert.equal(machine.capacity(),2)

// Force a prediction to survive the entire intermission. The oversized test
// window lets us withdraw a phase-3 result even after several protocol saves.
function provisionalFinish(peer) {
  const {trace,avertedKO:first}=delayedMatch(peer)
  const clean=runReplay(trace),game=start({initial:clean[0],capacity:128})
  assert.equal(game.capacity(),128)
  const timeline=eventTimeline(),published=[]
  function check(rows,begin,end) {
    assert.equal(rows.length,end-begin)
    for(const [i,row] of rows.entries()) {
      const tick=begin+i,expected=clean[tick+1]
      timeline.record(expected.state)
      assert.deepEqual(row,{tick,inputs:trace.pairs[tick],snapshot:expected,
        checksum:referenceSum(expected),events:timeline.confirm(tick)})
      published.push(...row.events)
    }
  }
  for(let t=0;t<first;t++) {
    game.advance(...trace.pairs[t],false)
    check(game.confirm(t),t,t+1)
  }

  const beforeKO=game.save(first)
  for(let n=0;n<=120;n++)game.advance(0,0,true)
  const provisional=game.snapshot()
  assert.equal(provisional.state.phase,3)
  assert.equal(provisional.state.event_0&31,14)
  game.advance(16,32,true)
  const drain=game.frame(),frozen=game.save(drain)
  game.advance(0,0,true)
  game.load(drain,frozen)
  assert.equal(game.frame(),provisional.tick+1)
  assert.deepEqual(game.snapshot(),provisional)
  assert.deepEqual(game.confirm(first-1),[])

  game.load(first,beforeKO)
  assert.deepEqual(game.snapshot(),clean[first])
  for(let t=first;t<trace.pairs.length;t++) {
    game.advance(...trace.pairs[t],false)
    if(t===first)assert.equal(game.snapshot().state.phase,1)
    if(t<trace.pairs.length-1)check(game.confirm(t),t,t+1)
  }
  const end=trace.pairs.length
  game.advance(0,0,true)
  check(game.confirm(end),end-1,end)
  assert.throws(()=>game.load(first,beforeKO),/frame/)
  game.advance(0,0,false)
  assert.deepEqual(game.confirm(end+1),[])
  assert.deepEqual(game.snapshot(),clean.at(-1))
  assert.equal(game.currentChecksum(),referenceSum(clean.at(-1)))
  assert.equal(new Set(published.map(e=>e.id)).size,published.length)
  assert.equal(published.filter(e=>e.kind===14).length,1)
  assert.ok(published.some(e=>e.tick===first&&e.kind===8))
  return end
}
const compared=provisionalFinish(1)+provisionalFinish(2)
console.log('Rollback adapter:',zero.length,'cell words checked,',compared,
  'confirmed ticks, two provisional results withdrawn')
