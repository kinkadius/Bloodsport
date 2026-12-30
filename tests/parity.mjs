// Freeze the Jin/Rei inputs and their observable state before migration.
// Rebaseline only from the named pre-migration build, never from today's game.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const file=new URL('traces/prototype.json',import.meta.url)
const html=readFileSync(new URL('../Bloodsport.html',import.meta.url),'utf8')
const data=JSON.parse(html.match(/const payload = (.*);\n/)[1])
const bytes=Buffer.from(data.wasm,'base64')
const digest=value=>createHash('sha256').update(value).digest('hex')
const fields=data.match.flatMap(([k,t])=>t==='i32'?[k]:data.fighter.map(f=>k+'.'+f))
const {instance}=await WebAssembly.instantiate(bytes)
const w=instance.exports
w.__wasm_call_ctors?.()
const p=w.blood_alloc(4*fields.length,16)
const baseHash='ab2d7f82e64b7097de4f18b89f06c9d06bb1493b2041437fc851114d6034d60d'
const expected=JSON.parse(readFileSync(file,'utf8'))
const projection=expected.fields
const indexes=projection.map(f=>fields.indexOf(f))
assert.ok(!indexes.includes(-1))
const result={baseline:baseHash,fields:projection,
  sheets:data.images.slice(1,3).map(s=>digest(Buffer.from(s.split(',')[1],'base64'))),
  registration:data.roster.slice(0,2).map(({animation:a})=>a.poses.map(n=>a.cuts[n])),trials:[]}
function trial(id,name,inputs,arcade=false) {
  w.bs_pair(p,id,1-id,arcade?1:2,arcade?0:188)
  const hash=createHash('sha256'),events=[],poses=new Set()
  let n=0,combo=0
  while(n<(arcade?12500:inputs.length)) {
    if(arcade)w.bs_step(p,0)
    else w.bs_step2(p,...inputs[n])
    const words=new Int32Array(w.memory.buffer,p,fields.length)
    const get=k=>words[fields.indexOf(k)]
    const projected=Buffer.alloc(4*projection.length)
    indexes.forEach((j,i)=>projected.writeInt32LE(words[j],i*4))
    // Compare the same elapsed round time against the frozen migration
    // fixture. Assert the new live clock first, then align the two origins.
    assert.equal(get('ticks'),99*54-(arcade?get('frame'):0))
    projected.writeInt32LE(get('ticks')+99*(60-54),projection.indexOf('ticks')*4)
    hash.update(projected)
    if(get('event'))events.push([n,get('event'),get('p.attack'),get('cpu.hp')])
    combo=Math.max(combo,get('p.combo'))
    poses.add(get('p.pose'))
    n++
    if(get('phase')===3)break
  }
  if(arcade)assert.ok(n<12500)
  if(name==='starter')assert.equal(combo,8)
  result.trials.push({id,name,ticks:n,combo,poses:[...poses],events,sha256:hash.digest('hex')})
}
for(const id of [0,1]) {
  const sequence=(n,keys)=>Array.from({length:n},(_,t)=>[keys[t]||0,0])
  trial(id,'starter',sequence(120,{0:16,6:32,18:8,19:2,20:16,37:8,38:2,39:8,40:2,41:16}))
  trial(id,'movement',sequence(208,{0:4,12:32,52:40,100:2,101:8,102:18,158:8,159:1,160:32}))
  trial(id,'offline',null,true)
}
// Keep the migration fixture frozen. Reviewed deltas use separate hashes.
// Crouching sweeps now retain their low hurtbox and down input. Offline
// fights also include dizzy, falling pursuit and actual (capped) HP loss.
const reviewed={
  movement:[
    '12ec800b80cdd4ca5616fdc5c1426a807046b743c84538b1ee41e3745e051b4d',
    'f92b9e8ede037fd351a64d0f0258505be070e5c04511e43ffa73aeec2261c03d'],
  offline:[
    'f48ccf088f09cd8d21a39fa955d9d9b2e68079a955496ec62e9354516acbb67c',
    '7a4b52643cedfaa0760c2da6a2be033e1f0eb36c368edcfa42453579a26a2536']
}
for(const trial of expected.trials)if(reviewed[trial.name]) {
  trial.sha256=reviewed[trial.name][trial.id]
  // Pursuit now keeps the falling velocity. The next wakeup is one tick earlier.
  if(trial.name==='offline' && trial.id===1) {
    const hit=trial.events.find(row=>row[0]===412)
    assert.deepEqual(hit,[412,1,0,1000])
    hit[0]=411
  }
}
assert.deepEqual(result,expected)
// Directly resolving the crouching tech takes precedence over spending
// meter on a buffered super. A new down-back charge survives the chord.
for(const id of [0,1]) {
  w.bs_pair(p,id,1-id,2,144)
  for(const mask of [8,2,8,2,57])w.bs_step2(p,mask,0)
  const words=new Int32Array(w.memory.buffer,p,fields.length)
  const get=k=>words[fields.indexOf('p.'+k)]
  assert.deepEqual([get('tech'),get('charge'),get('meter'),data.records[get('record')].id],
    [1,1,100,data.roster[id].id+'.jab'])
}
console.log(projection.length,'projected words per tick,',result.trials.reduce((n,t)=>n+t.ticks,0),'ticks including reviewed movement and offline deltas, both eight-hit starters, sprite hashes and all 24 pivots verified')
