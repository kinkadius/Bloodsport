// Local simulation only. Compare every newly confirmed boundary with a
// separate, uninterrupted instance of the packaged two-player engine.
import assert from 'node:assert/strict'
import {wasm,ptr,payload,bytes,matchSnapshots} from './packaged.mjs'
import {eventTimeline} from '../src/events.js'
import {rollbackDriver} from '../src/rollback.js'

const [jin,rei]=['jin','rei'].map(id=>payload.roster.findIndex(f=>f.id===id))
const snapshots=matchSnapshots(payload,wasm,ptr)
const reference=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
reference.__wasm_call_ctors?.()
const words=payload.match.reduce((n,[,kind])=>n+(kind==='i32'?1:payload.fighter.length),0)
const address=reference.blood_alloc(words*4,16)
const clean=matchSnapshots(payload,reference,address)
const six=16|32|2048|4096|8192|16384
let compared=0

function start(mode=2) {
  wasm.bs_pair(ptr,jin,rei,mode,150)
  return snapshots.save()
}

function trial(initial,pairs,{remote=2,...limits}={}) {
  const base=initial.tick,frames=[initial],batches=[],expected=eventTimeline()
  clean.restore(initial)
  for(const [a,b] of pairs) {
    reference.bs_step2(address,a,b)
    const frame=clean.save()
    assert.equal(frame.tick,base+frames.length)
    frames.push(frame)
    expected.record(frame.state)
    batches.push(expected.confirm(frame.tick-1))
  }
  snapshots.restore(initial)
  const timeline=eventTimeline(),calls={restores:[],steps:0,records:0,commits:[]}
  const driver=rollbackDriver({
    snapshots:{save:snapshots.save,restore(frame) {
      calls.restores.push(frame.tick)
      snapshots.restore(frame)
    }},
    step(a,b) {
      calls.steps++
      assert.equal(a,wasm.bs_clean(a))
      assert.equal(b,wasm.bs_clean(b))
      wasm.bs_step2(ptr,a,b)
      return snapshots.read()
    },
    clean:wasm.bs_clean,remote,...limits,
    timeline:{
      record(g){calls.records++;timeline.record(g)},
      confirm(tick){calls.commits.push(tick);return timeline.confirm(tick)}
    }
  })
  let confirmed=base-1,commits=0
  function verify(result,status='ok') {
    assert.equal(result.status,status)
    assert.equal(result.next,snapshots.save().tick)
    assert.equal(calls.steps,calls.records)
    assert.ok(result.confirmed>=confirmed&&result.confirmed<result.next)
    if(result.confirmed>confirmed) {
      assert.equal(calls.commits[commits++],result.confirmed)
    }
    assert.equal(calls.commits.length,commits,'only publish the final contiguous prefix')
    const events=[]
    while(confirmed<result.confirmed) {
      const tick=++confirmed,i=tick-base
      const record=driver.inputs(tick)
      assert.equal(record.local,wasm.bs_clean(pairs[i][2-remote]))
      assert.equal(record.actual,wasm.bs_clean(pairs[i][remote-1]))
      const before=driver.checkpoint(tick+1)
      const diff=clean.compare(frames[i+1],before)
      if(diff)assert.fail(JSON.stringify({diff,record,versions:initial.versions,seed:initial.state.seed}))
      events.push(...batches[i])
      compared++
    }
    assert.deepEqual(result.events,events)
    return result
  }
  function advance(i,delayed=false) {
    const pair=pairs[i]
    const result=verify(driver.advance(pair[2-remote],delayed?undefined:pair[remote-1]))
    assert.equal(result.next,base+i+1)
    return result
  }
  const deliver=(...indices)=>verify(driver.receive(indices.map(i=>[base+i,pairs[i][remote-1]])))
  function done() {
    assert.equal(confirmed,base+pairs.length-1)
    assert.deepEqual(snapshots.save(),frames.at(-1))
    assert.deepEqual(timeline.visuals(confirmed),expected.visuals(confirmed))
    return driver.stats()
  }
  return {driver,advance,deliver,verify,done,calls,timeline}
}

for(const limits of [{capacity:0},{capacity:1.5},{maxLead:-1},{capacity:2,maxLead:3},{remote:0}])
  assert.throws(()=>rollbackDriver(limits),RangeError)

// SOCD is cleaned independently on both seats. The interruption flag is a
// pulse. All six held attacks survive prediction and release on the next tick.
for(const remote of [1,2]) {
  const masks=[six|8|3|1024,six|8|3,0]
  const pairs=masks.map(mask=>remote===2?[six|15,mask]:[mask,six|15])
  const {driver,advance,deliver,calls,done}=trial(start(),pairs,{remote,capacity:2})
  advance(0)
  assert.deepEqual(driver.inputs(0),{tick:0,local:six,predicted:null,actual:six|8|1024})
  advance(1,true)
  assert.deepEqual(driver.inputs(1),{tick:1,local:six,predicted:six|8,actual:null})
  const match=deliver(1,1)
  assert.deepEqual([match.from,match.depth,calls.restores,calls.steps],[null,0,[],2])
  advance(2,true)
  assert.equal(deliver(2).from,2)
  assert.deepEqual(calls.restores,[2])
  assert.equal(snapshots.read()[remote===2?'cpu':'p'].released,six|8)
  assert.equal(done().replaySteps,1)
}

// Fill the entire retained window with missing inputs after a long known
// prefix. A rejected batch must leave even its valid members untouched.
const prefix=19
const pairs=Array.from({length:prefix},()=>[0,0]).concat([
  [8|3|six,8|3],[8,9],[10,17],[2|2048|4096,17],[6,17],[0,0]
])
const full=trial(start(),pairs,{capacity:6})
const {driver,advance,deliver,verify,calls}=full
for(let i=0;i<pairs.length;i++)advance(i,i>=prefix)
const initialStats=driver.stats()
assert.deepEqual([initialStats.oldest,initialStats.lead,initialStats.retained],[prefix,6,6])
assert.equal(driver.inputs(prefix-1),null)
assert.equal(driver.checkpoint(prefix-1),null)
driver.inputs(prefix).actual=1
driver.checkpoint(prefix).state.p.hp=0
assert.equal(driver.inputs(prefix).actual,null)
assert.ok(driver.checkpoint(prefix).state.p.hp>0)
const before=snapshots.save()
verify(driver.advance(0),'stalled')
verify(driver.advance(0,0),'stalled')
const valid=[prefix,8]
verify(driver.receive([valid,[prefix-1,16]]),'too-old')
verify(driver.receive([valid,[prefix+6,0]]),'too-far')
verify(driver.receive([valid,[prefix,1]]),'conflict')
assert.throws(()=>driver.receive([valid,[prefix+1,null]]),RangeError)
assert.throws(()=>driver.receive([[0.25,1]]),RangeError)
assert.deepEqual(snapshots.save(),before)
assert.deepEqual(driver.stats(),initialStats)
assert.equal(driver.inputs(prefix).actual,null)
assert.equal(calls.steps,pairs.length)

// Later actuals never confirm across a gap. Only unknown rows get fresh
// predictions. A duplicate agrees even if its uncleaned directions differ.
const odd=deliver(prefix+5,prefix+3,prefix+1)
assert.deepEqual([odd.from,odd.depth,odd.confirmed],[prefix+1,5,prefix-1])
assert.equal(driver.inputs(prefix+2).predicted,9)
assert.equal(driver.inputs(prefix+4).predicted,17)
assert.equal(driver.inputs(prefix+5).actual,0)
verify(driver.receive([[prefix+5,15]]))
verify(driver.receive([valid,[prefix+5,1]]),'conflict')
assert.equal(driver.inputs(prefix).actual,null)
assert.equal(deliver(prefix+4,prefix+2).from,prefix+2)
const oldest=deliver(prefix)
assert.deepEqual([oldest.from,oldest.depth,oldest.confirmed],[prefix,6,prefix+5])
verify(driver.receive([[prefix,1]]),'conflict')
assert.deepEqual(calls.restores,[prefix+1,prefix+2,prefix])
const stats=full.done()
assert.deepEqual([stats.rewinds,stats.maxDepth,stats.replaySteps,stats.lead],[3,6,15,0])
assert.equal(calls.steps,pairs.length+stats.replaySteps)
let measured=0
for(let tick=prefix;tick<pairs.length;tick++)measured+=Buffer.byteLength(JSON.stringify({
  ...driver.inputs(tick),before:driver.checkpoint(tick)
}))
assert.equal(stats.historyBytes,measured)

// A separately configured lead bound stops even when history has space.
// Advance confirmation in two jumps while the latest tick stays speculative.
const short=trial(start(),[[16,0],[0,0],[0,0],[0,0]],{capacity:8,maxLead:3,remote:1})
short.advance(0,true)
short.advance(1)
short.advance(2,true)
short.verify(short.driver.advance(0,0),'stalled')
assert.equal(short.deliver(0).confirmed,1)
short.advance(3)
assert.equal(short.deliver(2).confirmed,3)
short.done()
const lockstep=trial(start(),[[0,0]],{maxLead:0})
lockstep.verify(lockstep.driver.advance(0),'stalled')
lockstep.advance(0)
lockstep.done()

// Use a larger stress window to cross a full round break. A late jab ends
// the match five ticks sooner, then an earlier jump withdraws the knockout
// and reopens play. No transient score or sound escapes either replay.
const decider=start(1)
decider.tick=67
Object.assign(decider.state,{round:3,ticks:5,sim_tick:decider.tick})
Object.assign(decider.state.p,{x:550,hp:1,wins:1})
Object.assign(decider.state.cpu,{x:700,hp:1,wins:1})
const sequence=Array.from({length:130},(_,i)=>[0,i===0?4:i===1?16:0])
const reopen=trial(decider,sequence,{capacity:130})
for(let i=0;i<sequence.length;i++)reopen.advance(i,i<2)
const shortened=reopen.deliver(1)
assert.deepEqual([shortened.next,shortened.events,shortened.confirmed],[decider.tick+125,[],decider.tick-1])
assert.equal(snapshots.read().phase,3)
assert.equal(reopen.driver.stats().buffered,5)
assert.equal(reopen.driver.checkpoint(shortened.next+1),null)
reopen.verify(reopen.driver.advance(0,0),'terminal')
const reopened=reopen.deliver(0)
assert.deepEqual(reopened.events.map(e=>[e.kind,e.actor]),[[7,0]])
assert.equal(snapshots.read().round,4)
assert.equal(reopen.done().buffered,0)

// A confirmed terminal result is published exactly once. Even a matching
// delivery after match end cannot replay the sound or consume an extra pair.
const finalPairs=sequence.slice(0,125)
finalPairs[0]=[0,0]
const terminal=trial(decider,finalPairs)
for(let i=0;i<7;i++)terminal.advance(i,i===1)
assert.deepEqual(terminal.deliver(1).events.map(e=>e.kind),[1,7])
for(let i=7;i<124;i++)terminal.advance(i)
assert.deepEqual(terminal.advance(124).events.map(e=>e.kind),[14])
terminal.verify(terminal.driver.advance(0,0),'terminal')
assert.deepEqual(terminal.deliver(124).events,[])
terminal.done()
console.log('Local rollback:',compared,'confirmed boundaries. Six-tick window:',
  stats.historyBytes,'retained JSON bytes,',stats.maxDepth,'max depth,',stats.replaySteps,
  'replay steps. Old input rejected, lead bounded, terminal correction passed.')
