// Complete CPU matches, then drive the same initial pair without decisions.
// Only RNG and intent bookkeeping are private to the CPU adapter.
import assert from 'node:assert/strict'
import {wasm,ptr,state,payload,snapshot} from './packaged.mjs'
const privateFields=['seed','plan','think']
const playable=payload.roster.flatMap((p,i)=>p.playable?[i]:[])
for(const a of playable)for(const b of playable){
  const start=()=>wasm.bs_pair(ptr,a,b,1,0)
  start()
  const name=payload.roster[a].id+' vs '+payload.roster[b].id
  const initial=snapshot(),pairs=[]
  let g=state(),damaged=false
  while(g.phase!==3 && pairs.length<18500){
    wasm.bs_step(ptr,0)
    g=state()
    assert.deepEqual([g.p.id,g.cpu.id,g.p.book,g.cpu.book],[a,b,payload.roster[a].book,payload.roster[b].book])
    damaged ||= g.p.hp<payload.roster[a].health
    const expected=snapshot()
    for(const i of privateFields)expected.state[i]=initial.state[i]
    pairs.push([g.cpu.previous,expected])
  }
  assert.equal(g.phase,3,name)
  assert.ok(damaged,name+' CPU did not land any attacks')
  start()
  for(const [i,[keys,expected]] of pairs.entries()){
    wasm.bs_step2(ptr,0,keys)
    assert.deepEqual(snapshot(),expected,name+' tick '+i)
  }
  console.log(name,pairs.length,'ticks',g.round,'rounds, replay matched')
}
