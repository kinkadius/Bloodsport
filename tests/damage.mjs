// MON-204. Capture both cleaned masks and the actual post-contact state.
// Every replay compares the entire flat Match at every remaining tick.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {wasm,ptr,state,payload,snapshot,restore,bytes} from './packaged.mjs'

const path=new URL('traces/damage.json',import.meta.url)
const report={
  wasm_sha256:createHash('sha256').update(bytes).digest('hex'),
  reset:'bs_pair(attacker, Rei, mode 4, 145 units). Full P1 meter, no automatic refill.',
  inputs:['repeat','P1','P2'],
  posture:['unused','standing','crouching','airborne'],
  checkpoints:['tick (0-based)','result','posture','hp before','loss','hp after','stun added',
    'gauge','restriction','combo','combo damage','P1 meter','P2 meter','juggle','reel',
    'air reset','knockdown','dizzy pending','dizzy'],
  trials:[]
}
const left=1,right=2,up=4,down=8,lp=16,lk=32,mp=2048,mk=8192
const art=t=>({[t]:down,[t+1]:right,[t+2]:down,[t+3]:right|lp})
const roster=id=>payload.roster.findIndex(f=>f.id===id)
function trial(name,count,commands,response,resume,attacker='jin') {
  const start=()=>{
    wasm.bs_pair(ptr,roster(attacker),roster('rei'),4,145)
    const words=snapshot()
    words.state.p.meter=payload.roster[roster(attacker)].meterCapacity
    restore(words)
  }
  start()
  const frames=[],saved=[],inputs=[],checkpoints=[]
  let last=state()
  for(let t=0;t<count;t++) {
    const p=wasm.bs_clean(commands[t]||0), q=wasm.bs_clean(response(t))
    const run=inputs.at(-1)
    if(run && p===run[1] && q===run[2])run[0]++
    else inputs.push([1,p,q])
    wasm.bs_step2(ptr,p,q)
    const g=state(), a=g.p, b=g.cpu
    frames.push(g)
    saved.push(snapshot())
    const result=a.result || (g.event===12?12:0)
    if(result)assert.equal(last.cpu.hp-b.hp,b.last_damage,name+' actual HP loss')
    if(result || resume.includes(t) || t===count-1)
      checkpoints.push([t,result,b.last_posture,last.cpu.hp,result?b.last_damage:0,b.hp,
        result?b.last_stun:0,b.stun_gauge,b.stun,a.combo,a.damage,a.meter,b.meter,
        b.juggle,b.reel,b.air_reset,b.knockdown,b.dizzy_pending,b.dizzy])
    last=g
  }
  const pairs=inputs.flatMap(([n,p,q])=>Array.from({length:n},()=>[p,q]))
  assert.equal(pairs.length,count)
  for(const after of [-1,...resume]) {
    if(after<0)start()
    else restore(saved[after])
    for(let i=after+1;i<count;i++) {
      wasm.bs_step2(ptr,...pairs[i])
      assert.deepEqual(snapshot(),saved[i],name+' restored after '+after+', tick '+i)
    }
  }
  report.trials.push({name,attacker,inputs,restoreAfter:resume,checkpoints})
  return frames
}

// One identical medium kick against each posture and guard. Tap Up at
// the start of the air trial to reach the strike during a real jump.
for(const [name,mask,expected] of [
  ['standing',0,[1,1,90,11,21]],
  ['crouching',down,[1,2,112,11,22]],
  ['guarded',right,[2,1,0,0,13]],
  ['crouch guard',right|down,[2,2,0,0,13]],
  ['airborne',up,[1,3,90,11,7]]
]) {
  const frames=trial(name,32,{0:mk},t=>t<=8?mask:0,[8])
  const {p,cpu:b}=frames[8]
  assert.deepEqual([p.result,b.last_posture,b.last_damage,b.last_stun,b.stun],expected,name)
  for(const {cpu} of frames.slice(9,9+b.stop)) {
    assert.equal(cpu.stun_clock,b.stun_clock)
    assert.equal(cpu.reel,b.reel)
  }
}
const idle=()=>0
const normal=trial('authored stun',10,{0:lp},idle,[2],'wick')[2].cpu
assert.deepEqual([normal.last_damage,normal.last_stun],[28,4])
const high=trial('overhead catches low guard',24,{0:mp|mk},()=>right|down,[15],'wick')[15].cpu
assert.deepEqual([high.last_posture,high.last_damage,high.stun],[2,54,19])
const grip=trial('throw',30,{0:lp|lk},idle,[2,8])
assert.deepEqual([grip[8].cpu.last_damage,grip[8].cpu.last_stun,grip[8].cpu.juggle],[110,13,2])
assert.equal(grip[25].cpu.juggle,0)
const chips=trial('guard every pulse',62,art(0),()=>right|down,[23,41])
assert.deepEqual(chips.filter(g=>g.p.result).map(g=>g.cpu.hp),[992,984,976,968,960])
assert.equal(chips.at(-1).cpu.stun_gauge,0)
const red=trial('red parry second pulse',36,art(0),t=>t<30?right|down:t===32?left:0,[23])
assert.deepEqual([red[32].p.result,red[32].cpu.last_damage,red[32].cpu.hp],[9,0,992])

// Identical downstream commands. Separate the jab's nominal loss from
// the scaling it imposes on every later hit.
const route={6:lk,20:down,21:right|lp,...art(38)}
const short=trial('kick wave super',96,route,idle,[38,69])
const full=trial('jab kick wave super',275,{0:lp,...route},idle,[19,41,85,93,123,153])
const losses=frames=>frames.filter(g=>g.p.result).map(g=>g.cpu.last_damage)
assert.deepEqual(losses(short),[90,97,64,56,48,40,38])
assert.deepEqual(losses(full),[52,81,86,56,48,40,38,38])
assert.equal(full[93].p.damage-short[93].p.damage,6)
assert.equal(full[85].cpu.stun_gauge,full[85].cpu.stun_limit)
assert.equal(full[85].cpu.dizzy_pending,120)
assert.equal(full[93].p.combo,8)
assert.equal(full[93].cpu.quick,0)
assert.equal(full[123].cpu.floor_age,1)
assert.equal(full[152].cpu.dizzy,0)
assert.equal(full[153].cpu.dizzy,120)
assert.deepEqual([full[273].cpu.stun_gauge,full[273].cpu.dizzy],[0,0])

// The same super chases a falling launcher and a recoverable air hit.
// The latter can parry. Missing that choice starts a new combo.
const pursuit=trial('falling pursuit',46,{0:down|lk,...art(10)},t=>t===36?left:0,[9,34,36])
assert.deepEqual([pursuit[34].cpu.juggle,pursuit[34].cpu.reel],[1,0])
assert.deepEqual([pursuit[36].p.combo,pursuit[36].cpu.juggle,pursuit[36].cpu.last_damage],[2,2,72])
assert.deepEqual([pursuit[43].cpu.floor_age,pursuit[43].cpu.juggle],[1,0])
for(const parry of [false,true]) {
  const frames=trial(parry?'parry reset':'miss reset',38,{0:lk,...art(10)},
    t=>t===0?up:t===35 && parry?left:0,[8,33])
  const {p,cpu}=frames[35]
  assert.equal(frames[33].cpu.air_reset,1)
  assert.ok(cpu.y>0)
  assert.deepEqual([p.result,p.combo,cpu.last_damage,cpu.juggle],
    parry?[8,1,0,0]:[4,1,81,2])
}
// A real airborne jab followed by a sweep on the first grounded tick.
// Down-back must already guard low when the pursuit state clears.
const landing=trial('guard on reset landing',23,{2:lp,10:down|lk},
  t=>t===0?up:t>=7?down|right:0,[6,21])
assert.deepEqual([landing[21].cpu.air_reset,landing[21].cpu.y],[1,11])
assert.deepEqual([landing[22].p.result,landing[22].cpu.last_posture,landing[22].cpu.hp],[2,2,948])
const json=JSON.stringify(report,null,2)+'\n'
if(process.argv[2]==='--refresh')writeFileSync(path,json)
assert.equal(readFileSync(path,'utf8'),json)
console.log(report.trials.length,'damage trials, paired replays and mid-action restores passed')
