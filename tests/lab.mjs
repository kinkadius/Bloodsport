// Run each Practice drill from its published reset. Record only cleaned
// pairs, replay in both seat orders, and query actual collision geometry.
import assert from 'node:assert/strict'
import {books} from '../data/books.mjs'
import {wasm, ptr, state, snapshot, payload} from './packaged.mjs'

function reset(book,mode) {
  const id=payload.roster.findIndex(f=>f.book===book)
  wasm.bs_pair(ptr,id,id,mode,id<0?112:payload.roster[id].spacing)
}
assert.deepEqual(payload.records,[null,...books.flatMap(b=>b.moves)])
const probe=wasm.blood_alloc(4*payload.probe.length,16)
function inspect(seat) {
  const before=snapshot()
  wasm.bs_probe(probe,ptr+seat*payload.fighter.length*4)
  assert.deepEqual(snapshot(),before,'inspecting the live record modified the match')
  const words=new Int32Array(wasm.memory.buffer,probe,payload.probe.length)
  return Object.fromEntries(payload.probe.map((k,i)=>[k,words[i]]))
}
function invert(m) {return (m&~3)|((m&1)<<1)|((m&2)>>1)}
function run(book,keys,length,mode=2) {
  reset(book,mode)
  const frames=[]
  for(let t=0;t<length;t++) {
    const mask=keys[t]||0
    wasm.bs_step(ptr,mask)
    const g=state()
    frames.push({pair:[mask,g.cpu.previous],g,box:inspect(0),target:inspect(1)})
  }
  for(const side of [0,1]) {
    reset(book,mode)
    for(const {pair,g,box} of frames) {
      wasm.bs_step2(ptr,...(side?pair.map(invert).reverse():pair))
      const live=state()
      const a=side?live.cpu:live.p, b=side?live.p:live.cpu
      if(!side)assert.deepEqual(live,g)
      assert.deepEqual(inspect(side),box)
      for(const field of ['record','age','run','outcome','legal','stop','result','combo','damage','throw_phase'])
        assert.equal(a[field],g.p[field],field+' tick '+g.sim_tick)
      assert.equal(a.dir,side?-1:1)
      assert.equal(b.x-a.x,(g.cpu.x-g.p.x)*a.dir)
      if(!a.result)continue
      // Attack runs and shots use the same bottom-left world coordinates
      // as the overlay. Test the pre-push hurtbox, including on the right.
      const shot=a.shot_candidate!==0
      const w=shot?box.shot_width:box.width
      const h=shot?box.shot_height:box.height
      const x=shot?a.sx-Math.floor(w/2):a.pre_x+(side?-box.x-w:box.x)
      const y=shot?box.shot_y:a.pre_y+box.y
      assert.equal(wasm.bs_overlap(x,y,w,h,b.pre_x-40,b.pre_y,80,b.pre_height),1)
      assert.ok(live.spark_x>=x && live.spark_x<x+w && live.spark_y>=y && live.spark_y<y+h)
    }
  }
  return frames
}

// D1 is the first move update. Wick has two command samples before D1.
const record=id=>payload.records.findIndex(m=>m?.id===id)
const routes=[
  [4,{0:8200,7:8,8:10,9:18},0,[[7,record('sluice.heel_brake'),7,9,150,170],[28,record('sluice.spillway'),12,6,170,250]]],
  [5,{0:8,1:10,2:8194,33:16,36:2,37:8,38:42},2,
    [[10,record('wick.matchstep'),10,6,138,150],[34,record('wick.jab'),3,4,150,158],[43,record('wick.rising_knee'),5,7,158,232]]]
]
for(const [book,keys,lead,expected] of routes) {
  const frames=run(book,keys,lead+58)
  const hits=frames.filter(({g})=>g.p.result).map(({g})=>[
    g.sim_tick-lead,g.p.record,g.p.age,g.cpu.stop,g.cpu.pre_x-g.p.pre_x,g.cpu.x-g.p.x])
  assert.deepEqual(hits,expected)
  for(const [d,id,age,stop] of hits) {
    const frame=frames[lead+d-1],m=payload.records[id]
    assert.equal(m.outcomes.hitstop,stop)
    if(!m.projectile) {
      const phase=m.phases.find(p=>p.from<=age-1 && age-1<p.to)
      const shape=m.shapes.find(b=>b.id===phase.shape)
      assert.equal(frame.box.width,shape.width)
      assert.equal(frame.box.y,shape.y)
    }
    for(let t=1;t<=stop;t++){
      const g=frames[lead+d-1+t].g
      assert.equal(g.cpu.action_ticks,frame.g.cpu.action_ticks)
      assert.equal(g.p.action_ticks,frame.g.p.action_ticks+(m.projectile?t:0))
    }
  }
  const blocked=run(book,keys,lead+22,3)
  const contact=blocked.find(({g})=>g.p.result).g
  assert.equal(contact.p.result,2)
  assert.equal(contact.p.legal,0)
  assert.equal(contact.cpu.hp,1000)
  console.log('Practice book',book,'mirrored display contacts',hits.map(h=>h[0]))
}
const sample=run(1,{0:2048},30)
assert.deepEqual(sample.filter(f=>f.g.p.result).map(f=>f.g.sim_tick),[6,14])
assert.deepEqual(sample.filter(f=>f.g.p.legal).map(f=>f.g.sim_tick),[14,15,16,17,18,19])
for(const {g,box} of sample) {
  if(g.p.age>=8 && g.p.age<=10)assert.equal(box.width,0)
}
assert.equal(sample.at(-1).g.p.action_ticks,24)
assert.equal(sample.at(-1).g.p.record,0)
for(const book of [4,5]) {
  const grip=books[book-1].moves.find(m=>m.input.command==='LP+LK')
  const n=book===4?0:8
  const keys=Array(n).fill(2).concat(48)
  const trial=run(book,keys,n+20)
  const caught=trial[n+2], release=trial[n+8].g
  assert.equal(caught.g.event,10)
  assert.equal(caught.box.width,grip.shapes[0].width)
  assert.equal(release.event,12)
  assert.equal(release.p.damage,grip.outcomes.damage)
  assert.equal(release.p.stop,grip.outcomes.hitstop)
  assert.equal(release.cpu.x-caught.g.cpu.x,grip.outcomes.push)
}
console.log('Practice reset, both step paths, read-only probes, gap and grip data verified')

// A fixture book must not inherit the stand-in sprite's walking speed.
for (const [i,{fighters}] of books.slice(3,5).entries()) {
  const m=fighters[0].movement
  for(const back of [false,true]) {
    const dash=back?m.dashBack:m.dashForward
    const key=back?1:2
    const frames=run(i+4,{0:key,2:key},2+dash.ticks)
    const sign=back?-1:1
    assert.equal(frames[0].g.p.x,640-(i?120:75)+sign*(back?m.walkBack:m.walkForward))
    assert.equal(frames[2].g.p.dash,dash.ticks)
    assert.equal(frames.at(-1).g.p.dash,1)
    if(back)assert.equal(frames[1].g.p.x-frames.at(-1).g.p.x,dash.distance)
  }
}
