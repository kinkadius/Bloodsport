// Compare the staged exchange against actual paired Blood steps. The viewer
// owns its poses, while the move books and collision engine own contacts.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {wasm,ptr,payload,snapshot,restore,state} from './packaged.mjs'
import plan from '../assets/candidates/MON-217/v01/timeline.js'
import {animationCues} from '../data/records.mjs'
const read=name=>readFileSync(new URL('../assets/candidates/MON-217/v01/'+name,import.meta.url),'utf8')
const reel=JSON.parse(read('reel.js').split('const reel = ')[1])
const logs=JSON.parse(read('contacts.json'))
const probe=wasm.blood_alloc(payload.probe.length*4,16)
const masks={break:[8200],rush:[8,10,8194],lowguard:[8200],lowparry:[8200],
  highguard:[8,10,8194],highparry:[8,10,8194],heelmiss:[8200],toe:[40],
  chop:[10240],lock:[48],trip:[48],entry:[16],gate:[4104],spark:[8,10,18],hand:[16]}
for(const m of payload.records.slice(1).filter(m=>Object.hasOwn(reel.moves,m.id))) {
  const animated=reel.moves[m.id]
  assert.deepEqual(animated.phases,m.phases)
  assert.deepEqual(animated.cues.map(({cel,from,to,sound})=>({cel,from,to,sound})),animationCues(m))
}
let count=0
for(const {clip,facing,contacts} of logs) {
  const key=clip+' '+facing
  const {actor,start,result}=reel.clips[clip]
  const view=plan(reel,clip,facing)
  assert.deepEqual(view.contacts,contacts,key)
  const origin=640-facing*Math.floor(start/2)
  const left=facing===1?2:1, right=3-left
  const position=origin+start*facing
  const [attacker,defender]=[actor,1-actor].map(i=>payload.roster.findIndex(f=>f.id===['sluice','wick'][i]))
  wasm.bs_pair(ptr,attacker,defender,2,start)
  const config=snapshot()
  function field(slot,name,value){
    config.state[slot?'cpu':'p'][name]=value
  }
  for(const slot of [0,1]){
    const dir=slot?-facing:facing
    field(slot,'dir',dir)
    field(slot,'side',dir)
  }
  field(0,'x',origin)
  // A forward input on the parry tick also walks one step toward the
  // hit. Offset the standing start so the contacting bodies match.
  field(1,'x',position+(clip==='highparry'?reel.step[1-actor]*facing:0))
  restore(config)
  function step(mask=0,response=0) {
    if(facing<0)mask=(mask&~3)|((mask&1)<<1)|((mask&2)>>1)
    wasm.bs_step2(ptr,mask,response)
    return state()
  }
  const sequence=masks[clip]||[0]
  const lead=sequence.length-1
  for(const mask of sequence.slice(0,lead))step(mask)
  let n=0
  for(const frame of view.frames.filter(f=>f.display>0)){
    const d=frame.display
    let mask=d===1?sequence.at(-1):0
    if(clip==='break')mask=({8:8,9:10,10:18})[d]||mask
    if(clip==='rush')mask=({32:16,35:2,36:8,37:42})[d]||mask
    if(result==='walk')mask=d<=16?2:0
    let response=result==='guard'?(clip==='lowguard'?264:256):0
    if(clip==='highparry' && d===10)response=right
    if(clip==='lowparry' && d===7)response=8
    const g=step(mask,response), a=g.p,b=g.cpu
    if(result==='walk')assert.equal(a.x,frame.owner.x,key)
    if(!a.result && ![10,12].includes(g.event))continue
    const c=contacts[n++]
    assert.ok(c,key+' unexpected contact at '+d)
    const actual=({1:'hit',2:'guard',8:'parry',10:'catch',12:'throw'})[g.event]
    const move=a.throw_phase?reel.clips[clip].sequence[0]:payload.records[Math.abs(a.candidate)-8].id
    assert.deepEqual([move,d,a.action_ticks-lead,a.stop,b.stop,actual,Math.abs(b.x-a.x)],
      [c.move,c.display,c.action,c.ownerStop,c.targetStop,c.result,c.after],key)
    if(c.result==='throw')continue
    assert.equal(Math.abs(a.pre_x-b.pre_x),c.distance,key)
    assert.deepEqual([b.pre_x-40,b.pre_y,80,b.pre_height],c.body,key)
    wasm.bs_probe(probe,ptr)
    const words=new Int32Array(wasm.memory.buffer,probe,payload.probe.length)
    const box=Object.fromEntries(payload.probe.map((k,i)=>[k,words[i]]))
    const shape=c.age===null?[a.pre_x+(facing===1?box.x:-box.x-box.width),a.pre_y+box.y,box.width,box.height]:
      [a.sx-Math.floor(box.shot_width/2),box.shot_y,box.shot_width,box.shot_height]
    assert.deepEqual(shape,c.strike,key)
    if(c.age!==null)assert.equal(a.shot_ticks,c.age,key)
    count++
  }
  assert.equal(n,contacts.length,key)
}
assert.equal(logs.length,2*Object.keys(reel.clips).length)
console.log(logs.length,'mirrored playbacks,',count,'contact rectangles and all 12 move cue maps matched')
