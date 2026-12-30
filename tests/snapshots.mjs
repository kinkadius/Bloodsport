// Local simulation. Each restore uses a new WebAssembly instance, a different
// allocation, and JSON data alone. No live controllers or presentation hooks.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {wasm,ptr,payload,bytes,matchSnapshots} from './packaged.mjs'

const {save,read,restore,compare}=matchSnapshots(payload,wasm,ptr)
const module=new WebAssembly.Module(bytes)
const fields=payload.match.flatMap(([key,kind])=>
  kind==='i32'?[[key]]:payload.fighter.map(field=>[key,field]))
const [jin,rei]=['jin','rei'].map(id=>payload.roster.findIndex(f=>f.id===id))
const {parry}=JSON.parse(readFileSync(new URL('traces/meter.json',import.meta.url)))
let comparisons=0,restores=0

// Index the clean run by the *next* tick, including the initial checkpoint.
function replay(pairs,starts,step='bs_step2') {
  const frames=[save()]
  for(const pair of pairs) {
    wasm[step](ptr,...pair)
    frames.push(save())
  }
  for(const start of starts) {
    const fresh=new WebAssembly.Instance(module).exports
    fresh.__wasm_call_ctors?.()
    fresh.blood_alloc(64,16)
    const base=fresh.blood_alloc(4*fields.length,16)
    assert.notEqual(base,ptr)
    const other=matchSnapshots(payload,fresh,base)
    const checkpoint=JSON.parse(JSON.stringify(frames[start]))
    // A growth operation invalidates cached views into WebAssembly memory.
    fresh.memory.grow(0)
    other.restore(checkpoint)
    restores++
    for(let tick=start;tick<=pairs.length;tick++) {
      assert.equal(frames[tick].tick,tick)
      assert.equal(compare(frames[tick],other.save()),null,'pre-tick '+tick)
      // Independent check on the exact Match extent, including every i32.
      const original=frames[tick].state
      const expected=fields.map(([key,field])=>field?original[key][field]:original[key])
      assert.deepEqual([...new Int32Array(fresh.memory.buffer,base,fields.length)],expected)
      if(tick<pairs.length)fresh[step](base,...pairs[tick])
      comparisons++
    }
    assert.deepEqual(checkpoint,frames[start])
  }
  return frames
}

// Jab hitstop with an accepted EX Wave still pending. It must activate after
// the pause, even though the player released both punches before the cancel.
wasm.bs_pair(ptr,jin,rei,2,150)
const jab=[16,0,8,10,2|2048|4096]
const buffered=replay(Array.from({length:56},(_,i)=>[jab[i]||0,0]),[0,5,7])
const pending=buffered[7].state.p
assert.ok(pending.ttl>0&&pending.stop>0&&pending.previous===0)
assert.equal(payload.records[pending.pending_record].id,'jin.ex_wave')
assert.equal(buffered[12].state.p.record,pending.pending_record)

// A parried projectile and its defender are stopped independently when the
// owner launches Sun Wheel. P2 presses and releases all six buttons in flash.
wasm.bs_pair(ptr,jin,rei,4,parry.distance)
wasm.bs_arts(ptr,1,1)
const start=save()
start.state.p.meter=parry.dots
restore(start)
const six=16|32|2048|4096|8192|16384
const flash=replay(Array.from({length:108},(_,i)=>
  [parry.owner[i]||0,i===50?six|8:parry.defender[i]||0]),[43,49,51,55])
const frozen=flash[51].state
assert.ok(frozen.freeze>0&&frozen.cpu.stop>0&&frozen.p.shot&&frozen.p.shot_stop>0)
assert.equal(frozen.cpu.history_0,32768|six|8)
assert.equal(frozen.cpu.pressed,six|8)
assert.equal(flash[52].state.cpu.released,six|8)
assert.equal(flash[59].state.cpu.history_8,frozen.cpu.history_0)
assert.equal(flash[59].state.frame,frozen.frame)
assert.ok(flash.at(-1).state.frame>frozen.frame)

// Force the last clock update, then restore in the break. The finish record
// belongs to the old round, but the score and input tick carry into the next.
wasm.bs_pair(ptr,jin,rei,1,0)
const last=save()
last.state.ticks=1
last.state.p.hp--
restore(last)
const rounds=replay(Array.from({length:130},()=>[0,0]),[60])
assert.equal(rounds[60].state.phase,2)
assert.equal(rounds[60].state.finish_tick,0)
assert.equal(rounds[60].state.winner,2)
assert.equal(rounds.at(-1).state.round,2)
assert.equal(rounds.at(-1).state.cpu.wins,1)

// Restore the offline controller too, including its evolving RNG and intent.
wasm.bs_pair(ptr,rei,jin,1,0)
const arcade=replay(Array.from({length:150},()=>[0]),[15],'bs_step')
assert.notEqual(arcade[15].state.seed,arcade[0].state.seed)
assert.deepEqual(read(),arcade.at(-1).state)

// A single changed word must identify the exact field, regardless of JSON
// property order. The tick is the checkpoint boundary, not the round frame.
const original=flash[51]
assert.deepEqual(Object.keys(original),['format','versions','tick','state'])
assert.deepEqual(original.versions,payload.versions)
assert.deepEqual(Object.keys(original.state),payload.match.map(([key])=>key))
for(const key of ['p','cpu'])assert.deepEqual(Object.keys(original.state[key]),payload.fighter)
for(const path of fields) {
  const changed=structuredClone(original)
  const target=path.length===2?changed.state[path[0]]:changed.state
  const key=path.at(-1),expected=target[key],actual=expected+1
  target[key]=actual
  if(key==='sim_tick')changed.tick=actual
  assert.deepEqual(compare(original,changed),{tick:51,field:path.join('.'),expected,actual})
}
const reversed=structuredClone(original)
reversed.state=Object.fromEntries(Object.entries(reversed.state).reverse())
assert.equal(compare(original,reversed),null)
reversed.state.cpu.history_8++
reversed.state.p.charge++
assert.equal(compare(original,reversed).field,'p.charge')
assert.deepEqual(compare(original,flash[52]),{tick:51,field:'sim_tick',expected:51,actual:52})

// Drop just HP from P2 on input tick 50. The first differing checkpoint is
// the state before tick 51, even though the action clock is still frozen.
restore(flash[49])
wasm.bs_step2(ptr,0,0)
assert.equal(compare(flash[50],save()),null)
const withoutHP=(six|8)&~4096
wasm.bs_step2(ptr,0,withoutHP)
assert.deepEqual(compare(original,save()),
  {tick:51,field:'cpu.previous',expected:six|8,actual:withoutHP})

// Faults, including at the final word, must leave the current match intact.
const before=save()
function reject(edit,reason) {
  const bad=structuredClone(original)
  edit(bad)
  assert.throws(()=>restore(bad),reason)
  assert.throws(()=>compare(original,bad),reason)
  assert.deepEqual(save(),before)
}
for(const key of ['build','rules','data']) {
  reject(s=>s.versions[key]+='-other',new RegExp(key+' version'))
  assert.throws(()=>matchSnapshots({...payload,versions:{...payload.versions,[key]:''}},wasm,ptr),/version/)
}
reject(s=>s.format++,/format/)
reject(s=>s.tick++,/tick/)
reject(s=>delete s.state.cpu.history_8,/cpu/)
reject(s=>s.state.p.canvas={},/snapshot p/)
reject(s=>s.state.seed='29',/seed/)
for(const invalid of [0.5,NaN,Infinity,2**31,-2147483649,null])
  reject(s=>s.state.event_7=invalid,/event_7/)
assert.throws(()=>restore(new Int32Array(fields.length)),/format/)
console.log(restores,'fresh restores,',comparisons,'checkpoint comparisons,',fields.length,
  'named fields and atomic rejection passed')
