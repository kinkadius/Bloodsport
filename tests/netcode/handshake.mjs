import assert from 'node:assert/strict'
import {bytes,matchSnapshots,payload} from '../packaged.mjs'
import {createHandshake} from '../../src/netcode/handshake.js'

const module=new WebAssembly.Module(bytes)
const fields=payload.match.flatMap(([name,kind])=>
  kind==='i32'?[[name]]:payload.fighter.map(field=>[name,field]))
const players=['one','two']
const setup={fighters:['jin','rei'],arts:[1,0],seed:29,mode:1,distance:0}
const wire=message=>JSON.parse(JSON.stringify(message))

// The two clients derive their checkpoints in separate Blood instances.
// Alternate seeds and fault injection only touch the client's own memory.
function client(localId,{versions=payload.versions,order=players,pairIds,edit,...changes}={}) {
  const data={...payload,versions}
  const wasm=new WebAssembly.Instance(module).exports
  wasm.__wasm_call_ctors?.()
  const ptr=wasm.blood_alloc(4*fields.length,16)
  const snapshots=matchSnapshots(data,wasm,ptr)
  const chosen={...setup,...changes}
  const ids=chosen.fighters.map(id=>data.roster.findIndex(kit=>kit.id===id))
  wasm.bs_pair(ptr,...(pairIds??ids),chosen.mode,chosen.distance)
  wasm.bs_arts(ptr,...chosen.arts)
  const local=snapshots.save()
  local.state.seed=chosen.seed
  edit?.(local.state)
  snapshots.restore(local)
  const options={payload:data,initial:snapshots.save(),players:order,setup:chosen,localId,clean:wasm.bs_clean}
  return {options,save:snapshots.save,step:(...pair)=>wasm.bs_step2(ptr,...pair)}
}

const left=client('one'),right=client('two')
let serial=0
function attempt(a=left,b=right) {
  let clock=0
  const session='attempt-'+(++serial)
  const make=({options},timeoutMs)=>createHandshake({...options,session,now:()=>clock,timeoutMs})
  const first=make(a,100),second=make(b,110)
  const [offerA]=first.begin().send,[offerB]=second.begin().send
  return {first,second,offerA,offerB,session,time:value=>clock=value}
}

function quiet(result,status='waiting') {
  assert.equal(result.status,status)
  assert.equal(result.start,null)
  assert.equal(result.play,null)
  assert.deepEqual(result.send,[])
}

function play(a,b) {
  const {first,second,offerA,offerB,session}=attempt(a,b)
  quiet(first.begin())
  const [readyB]=second.receive(wire(offerA)).send
  quiet(second.receive(wire(offerA)))
  // Deliver readiness twice before B's offer, then deliver A's commit
  // before A's ready. Neither packet alone can start the other client.
  quiet(first.receive(wire(readyB)))
  quiet(first.receive(wire(readyB)))
  const pending=first.receive(wire(offerB))
  assert.equal(pending.start,null)
  assert.deepEqual(pending.send.map(m=>m.type),['ready','commit'])
  const [readyA,commitA]=pending.send
  quiet(first.receive(wire(offerB)))
  quiet(second.receive(wire(commitA)))
  quiet(second.receive(wire(commitA)))
  const startB=second.receive(wire(readyA))
  assert.deepEqual(startB.send.map(m=>m.type),['commit'])
  // B's initial input overtakes its commit. A cannot submit yet. Neither
  // client can play until the other has prepared and submitted its input.
  const early=second.submit(2)
  assert.equal(early.play,null)
  const [inputB]=early.send
  quiet(first.receive(wire(inputB)))
  quiet(first.receive(wire(inputB)))
  quiet(first.submit(32))
  const startA=first.receive(wire(startB.send[0]))
  for(const [side,start,peer,packets] of [[a,startA,first,[offerB,readyB,...startB.send]],
                                        [b,startB,second,[offerA,readyA,commitA]]]) {
    assert.equal(start.status,'prepared')
    assert.equal(start.play,null)
    const {players,setup,localId}=side.options
    assert.deepEqual(start.start,{session,players,slot:players.indexOf(localId),setup,initial:side.save(),firstTick:0})
    assert.notEqual(start.start.initial,side.options.initial)
    for(const packet of packets)quiet(peer.receive(wire(packet)),'prepared')
    quiet(peer.begin(),'prepared')
    quiet(peer.poll(),'prepared')
  }
  assert.deepEqual(a.save(),b.save())
  assert.equal(a.save().tick,0)
  const pair=[]
  pair[startA.start.slot]=16
  pair[startB.start.slot]=2
  const playA=first.submit(16)
  const playB=second.receive(wire(playA.send[0]))
  for(const result of [playA,playB]) {
    assert.equal(result.status,'playing')
    assert.deepEqual(result.play,{tick:0,inputs:pair})
    assert.equal(result.start,null)
  }
  quiet(first.submit(16),'playing')
  quiet(first.receive(wire(inputB)),'playing')
  quiet(second.receive(wire(playA.send[0])),'playing')
  a.step(...playA.play.inputs)
  b.step(...playB.play.inputs)
  assert.equal(a.save().tick,1)
  assert.deepEqual(a.save(),b.save())
}
play(client('one'),client('two'))
const reversed={order:['two','one'],fighters:['wick','sluice'],arts:[0,0],seed:-7}
play(client('one',reversed),client('two',reversed))

// Real incompatible clients both reject even when each offer arrives before
// the other side's abort. State and setup are checked independently.
for(const [options,reason] of [
  ...['build','rules','data'].map(key=>[{versions:{...payload.versions,[key]:'other'}},new RegExp(key)]),
  [{order:['two','one']},/order/],
  [{fighters:['rei','jin']},/fighters/],
  [{arts:[1,1]},/arts/],
  [{seed:30},/seed/],
  [{edit:state=>state.cpu.history_8++},/cpu.history_8/]
]) {
  const other=client('two',options)
  const {first,second,offerA,offerB}=attempt(left,other)
  for(const result of [first.receive(wire(offerB)),second.receive(wire(offerA))]) {
    assert.equal(result.status,'rejected')
    assert.match(result.reason,reason)
    assert.match(result.reason,/new invitation/)
    assert.equal(result.start,null)
    assert.equal(result.send[0].type,'abort')
  }
  assert.deepEqual(left.save(),left.options.initial)
  assert.deepEqual(other.save(),other.options.initial)
}

// Let B validate A's offer and send ready. No early ready can bypass A's
// own comparison, even when the last field is the only difference.
function reject(edit,reason) {
  const {first,second,offerA,offerB}=attempt()
  const [ready]=second.receive(wire(offerA)).send
  quiet(first.receive(wire(ready)))
  const bad=wire(offerB)
  edit(bad)
  const result=first.receive(bad)
  assert.equal(result.status,'rejected')
  assert.equal(result.start,null)
  assert.match(result.reason,reason)
  assert.match(result.reason,/new invitation/)
  assert.deepEqual(result.send.map(m=>m.type),['abort'])
  quiet(second.receive(wire(result.send[0])),'rejected')
  quiet(first.receive(offerB),'rejected')
  quiet(second.receive(offerA),'rejected')
}
for(const [key,field] of fields)reject(({initial:{state}})=>{
  if(field)state[key][field]++
  else state[key]++
},/Initial state|tick/)
reject(m=>m.protocol++,/protocol/)
reject(m=>m.firstTick++,/tick/)
reject(m=>m.initial.tick++,/tick/)
reject(m=>m.initial.format++,/format/)
reject(m=>m.initial.state.p.hp=0.5,/p.hp/)
reject(m=>delete m.initial.state.cpu.history_8,/cpu/)
reject(m=>m.setup.mode=2,/mode/)
reject(m=>m.setup.distance=128,/distance/)
reject(m=>m.setup.arts=[1],/arts/)
reject(m=>m.players=null,/order/)
reject(m=>m.extra=1,/Malformed/)

const local={...left.options,session:'local'}
for(const change of [
  {session:''},{localId:'spectator'},{players:['one','one']},{players:['one']},
  {clean:null},{timeoutMs:0},{timeoutMs:Infinity},{initial:{...local.initial,tick:1}},
  {initial:{...local.initial,versions:{...payload.versions,data:'other'}}},
  ...[{seed:31},{fighters:['unknown','rei']},{arts:[2,0]},{mode:2},{distance:150}]
    .map(change=>({setup:{...setup,...change}}))
])assert.throws(()=>createHandshake({...local,...change}))

// A synthetic sample uses a real fighter's display ID but another move book.
for(const [slot,pairIds] of [[0,[-1,1]],[1,[0,-1]]]) {
  const synthetic=client('one',{pairIds,arts:[0,0]})
  const state=synthetic.save().state
  assert.deepEqual([state.p.id,state.cpu.id],[0,1])
  assert.throws(()=>createHandshake({...synthetic.options,session:'synthetic'}),new RegExp('book in slot '+slot))
}

for(const message of [null,{},[],{type:'unknown'},{type:'commit'},{type:'ready',extra:1},
                       {type:'input',tick:0,mask:0},
                       {type:'abort',outcome:'started'}]) {
  const {first,offerB}=attempt()
  const {session,from,protocol}=offerB
  const result=first.receive(message?.type?{session,from,protocol,...message}:message)
  assert.equal(result.status,'rejected')
  assert.equal(result.start,null)
}

function commits() {
  const run=attempt()
  const {first,second,offerA,offerB}=run
  const [readyA]=first.receive(offerB).send
  const [readyB]=second.receive(offerA).send
  const [commitA]=first.receive(readyB).send
  const [commitB]=second.receive(readyA).send
  return {...run,commitA,commitB}
}

function prepared() {
  const run=commits()
  assert.ok(run.first.receive(run.commitB).start)
  assert.ok(run.second.receive(run.commitA).start)
  return run
}

// Both endpoints validate controls, including CPU-only actions which Blood
// preserves for Practice. A conflicting second mask cannot replace the first.
for(const mask of [-1,1.5,3,12,64,128,256,512,32768,2**32,null,'16']) {
  const {first,second}=prepared()
  const [packet]=second.submit(0).send
  assert.equal(first.receive({...packet,mask}).status,'rejected')
  assert.equal(second.submit(mask).status,'rejected')
}
for(const change of [{tick:1},{slot:0},{protocol:0},{mask:1}]) {
  const {first,second}=prepared()
  const [packet]=second.submit(0).send
  quiet(first.receive(packet),'prepared')
  const conflict=first.receive({...packet,...change})
  assert.equal(conflict.status,'rejected')
  assert.equal(conflict.play,null)
  quiet(second.receive(conflict.send[0]),'rejected')
}
{
  const {first,second}=prepared()
  const [a]=first.submit(0).send
  const [b]=second.submit(1024).send
  assert.deepEqual(first.receive(b).play,{tick:0,inputs:[0,1024]})
  assert.deepEqual(second.receive(a).play,{tick:0,inputs:[0,1024]})
  const end=first.cancel()
  quiet(second.receive(end.send[0]),'cancelled')
  quiet(second.receive(a),'cancelled')
}
for(const action of ['poll','submit','receive']) {
  const {first,second,time}=prepared()
  const [packet]=second.submit(16).send
  time(100)
  const end=first[action](action==='receive'?packet:0)
  assert.equal(end.play,null)
  assert.equal(end.status,'timeout')
  quiet(second.receive(end.send[0]),'timeout')
}

for(const outcome of ['cancelled','timeout']) {
  const {first,second,offerB,time}=attempt()
  time(99)
  quiet(first.poll())
  if(outcome==='timeout')time(100)
  const closed=outcome==='cancelled'?first.cancel():first.poll()
  assert.equal(closed.status,outcome)
  assert.match(closed.reason,/new invitation/)
  quiet(second.receive(wire(closed.send[0])),outcome)
  quiet(first.receive(offerB),outcome)
  quiet(second.begin(),outcome)
  quiet(first.cancel(),outcome)

  // Only B receives a commit. Even if B's first input reaches A before
  // cancellation or deadline, neither endpoint may get a play result.
  const race=commits()
  const preparedB=race.second.receive(race.commitA)
  assert.ok(preparedB.start)
  assert.equal(preparedB.play,null)
  const early=race.second.submit(2)
  assert.equal(early.play,null)
  quiet(race.first.receive(early.send[0]))
  quiet(race.first.submit(16))
  if(outcome==='timeout')race.time(100)
  const end=outcome==='cancelled'?race.first.cancel():race.first.receive(race.commitB)
  assert.equal(end.status,outcome)
  assert.equal(end.start,null)
  assert.equal(end.play,null)
  quiet(race.second.receive(wire(end.send[0])),outcome)
  quiet(race.first.receive(race.commitB),outcome)
  quiet(race.second.receive(race.commitA),outcome)
  quiet(race.first.submit(16),outcome)
  quiet(race.second.submit(2),outcome)

  const retry=prepared()
  for(const packet of [race.offerB,race.commitB,early.send[0],end.send[0]])
    quiet(retry.first.receive(packet),'prepared')
  quiet(retry.first.receive({...retry.offerB,from:'foreign'}),'prepared')
  quiet(retry.first.receive(retry.offerA),'prepared')
  const a=retry.first.submit(16),b=retry.second.submit(0)
  assert.equal(a.play,null)
  assert.equal(b.play,null)
  assert.deepEqual(retry.first.receive(b.send[0]).play,{tick:0,inputs:[16,0]})
  assert.deepEqual(retry.second.receive(a.send[0]).play,{tick:0,inputs:[16,0]})
}

// Neither caller-owned data nor sent messages can change the agreed state.
{
  const options=structuredClone({...local,clean:null,payload:{match:payload.match,fighter:payload.fighter,
    versions:payload.versions,roster:payload.roster}})
  const first=createHandshake({...options,clean:local.clean})
  options.players.reverse()
  options.setup.arts.reverse()
  options.initial.state.seed++
  options.payload.fighter.pop()
  const second=createHandshake({...right.options,session:local.session})
  const [a]=first.begin().send,[b]=second.begin().send
  const [readyB]=second.receive(wire(a)).send
  a.initial.state.p.hp--
  a.setup.seed++
  b.initial.state=Object.fromEntries(Object.entries(b.initial.state).reverse())
  const [readyA]=first.receive(b).send
  b.initial.state.seed++
  const [commitB]=second.receive(readyA).send
  const [commitA]=first.receive(readyB).send
  assert.deepEqual(first.receive(commitB).start.initial,left.save())
  assert.deepEqual(second.receive(commitA).start.initial,right.save())
}
console.log('Handshake passed for both seat orders,',fields.length,
  'individual field changes, incompatible clients, reordered messages, tick-zero inputs, cancellation, timeout and retry')
