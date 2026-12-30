// Live paired inputs only. The same absolute masks are replayed after every trial.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {wasm,ptr,bytes,state,snapshot,payload} from './packaged.mjs'

const path=new URL('traces/matchup.json',import.meta.url)
const digest=b=>createHash('sha256').update(b).digest('hex')
const trials=[]
const actorId=name=>payload.roster.findIndex(f=>f.id===name)
const moves=Object.fromEntries(payload.records.slice(1).map(m=>[m.id,m]))
for(const attacker of ['sluice','wick'])for(const right of [false,true]){
  const pair=[attacker,attacker==='sluice'?'wick':'sluice']
  if(right)pair.reverse()
  const forward=right?1:2
  const a=right?'cpu':'p',b=right?'p':'cpu'
  const keeper=attacker==='sluice'
  const low=keeper?'sluice.heel_brake':'wick.ankle_tap'
  const startLow=keeper?8200:40
  const close=keeper?low:'wick.jab'
  const startup=id=>moves[id].phases.find(p=>p.kind==='active').from
  function trial(test,gap,keys,reply,expected,n=55){
    const reset=()=>wasm.bs_pair(ptr,...pair.map(actorId),4,gap)
    reset()
    const inputs=[],events=[],log=[],states=[]
    let prior=''
    for(let tick=0;tick<n;tick++) {
      const masks=[keys[tick]||0,reply(tick)]
      if(right)masks.reverse()
      const last=inputs.at(-1)
      if(last && masks.every((v,i)=>v===last[i+1]))last[0]++
      else inputs.push([1,...masks])
      wasm.bs_step2(ptr,...masks)
      const g=state(),f=g[a],target=g[b]
      assert.deepEqual([g.p.id,g.cpu.id],pair.map(actorId))
      const move=payload.records[f.record]?.id || (f.throw_phase?(keeper?'sluice.lock_turn':'wick.throw'):null)
      const key=JSON.stringify([move,f.run,f.throw_phase,f.legal])
      if(g.event)events.push(g.event)
      if(key!==prior || g.event || tick===n-1)log.push([tick,move,f.age||f.throw_age,g.event,
        f.x,target.x,f.combo,f.damage,target.hp,payload.records[f.legal]?.id??null,target.parry_route])
      prior=key
      states.push(snapshot())
    }
    const where=[attacker,a,test,gap].join(' ')
    assert.deepEqual(events,expected,where+' '+JSON.stringify(log))
    if(test.startsWith('low')) {
      assert.ok(log.some(row=>row[1]===low && row[2]===startup(low)+1))
      if(test==='low-hit')assert.equal(log.find(r=>r[3])[7],moves[low].outcomes.damage)
    }
    if(test.startsWith('confirm')){
      const hits=log.filter(r=>r[3]===1)
      assert.equal(log[0][1],close)
      if(hits.length===2) {
        assert.equal(hits[1][1],moves[close].cancels[0].target)
        assert.equal(hits[1][6],2)
        assert.equal(hits[1][7],moves[close].outcomes.damage+moves[hits[1][1]].outcomes.damage)
      } else assert.ok(!log.some(row=>row[1]===moves[close].cancels[0].target))
    }
    if(test==='throw-vs-parry')assert.equal(log.find(r=>r[3]===12)[7],moves[log[0][1]].outcomes.damage)
    reset()
    let i=0
    for(const [repeat,p1,p2] of inputs)for(let k=0;k<repeat;k++){
      wasm.bs_step2(ptr,p1,p2)
      assert.deepEqual(snapshot(),states[i++],where)
    }
    trials.push({pair,attacker,test,gap,inputs,events,log})
  }
  const neutral=()=>0
  const edge=moves[low].shapes[0]
  const miss=edge.x+edge.width+40
  for(const gap of [144,154]){
    trial('low-hit',gap,[startLow],neutral,[1])
    trial('low-guard',gap,[startLow],()=>8|forward,[2])
    trial('low-parry',gap,[startLow],t=>t===startup(low)?8:0,[8])
    trial('throw-vs-parry',gap,[48],t=>t===2?3-forward:0,[10,12])
    const route=keeper?{0:startLow,7:8,8:8|forward,9:forward|16}:{0:16,3:forward,4:8,5:8|forward|32}
    trial('confirm-hit',gap,route,t=>t>startup(close)?forward:0,keeper?[1,6,1]:[1,1])
    trial('confirm-guard',gap,route,()=>forward|8,[2])
  }
  for(const gap of [miss,miss+24])trial('low-miss',gap,[startLow],neutral,[])
  // At the same distance, Sluice can poke while Wick needs to advance.
  trial('choice-low',240,[startLow],neutral,keeper?[1]:[])
  if(!keeper)trial('choice-entry',240,[8,8|forward,8192|forward],neutral,[1])
}
const report={wasm_sha256:digest(bytes),mode:4,inputs:['repeat','P1','P2'],
  log:['tick','move','frame','event','attackerX','targetX','combo','damage','targetHP','cancel','defenderParry'],trials}
if(process.argv.includes('--refresh'))writeFileSync(path,JSON.stringify(report,null,2)
  .replace(/\[\n +((?:[\d-]+|null|"[\w.]+")(?:,\n +(?:[\d-]+|null|"[\w.]+"))*)\n +\]/g,(_,v)=>'['+v.replace(/\s/g,'')+']')+'\n')
else assert.deepEqual(report,JSON.parse(readFileSync(path,'utf8')))
console.log(trials.length,'live mirrored matchup trials and replays. At 240 Heel Brake lands, Ankle Tap misses, Matchstep closes.')
