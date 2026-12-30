// Exercise the packed ABI. Only starting balances are injected in the
// initial snapshot. Every action, contact and stop after that uses masks.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {wasm,ptr,state,snapshot,restore,payload} from './packaged.mjs'

const {sweep,parry}=JSON.parse(readFileSync(new URL('traces/meter.json',import.meta.url)))
const [jin,rei,sluice,wick]=['jin','rei','sluice','wick'].map(id=>payload.roster.findIndex(f=>f.id===id))
const record=id=>payload.records.findIndex(m=>m?.id===id)
const id=f=>payload.records[f.record]?.id
const flip=m=>(m&~3)|((m&1)<<1)|((m&2)>>1)
const lp=16,mp=2048,hp=4096,lk=32,mk=8192,hk=16384
const down=8,front=2,back=1
const width=payload.fighter.length
let trials=0, compared=0

// Seat order and absolute direction are reversed together. Never rely on
// the offline CPU, a refill, or a human being able to time a button pair.
for (const right of [false,true]) {
  const seat=right?'cpu':'p',other=right?'p':'cpu'
  const addr=ptr+(right?width*4:0)
  function reset(dots,distance=150,actor=jin,art=1) {
    const opponent=actor===jin?rei:jin
    wasm.bs_pair(ptr,...(right?[opponent,actor]:[actor,opponent]),4,distance)
    wasm.bs_arts(ptr,...(right?[1,art]:[art,1]))
    const initial=snapshot()
    initial.state[seat].meter=dots
    restore(initial)
  }
  function step(a=0,b=0) {
    if(right)wasm.bs_step2(ptr,flip(b),flip(a))
    else wasm.bs_step2(ptr,a,b)
    const g=state()
    return {g,f:g[seat],t:g[other]}
  }
  function trial(name,setup,mask,n,resume,check) {
    const inputs=[],frames=[],log=[]
    setup()
    for(let i=0;i<n;i++) {
      const pair=mask(i)
      inputs.push(pair)
      const row=step(...pair)
      log.push(row)
      const before=snapshot()
      check?.(row,i)
      assert.deepEqual(snapshot(),before,'read-only cancel query')
      frames.push(before)
    }
    for(const from of [0,resume]) {
      if(!from)setup()
      else restore(frames[from-1])
      for(let i=from;i<n;i++) {
        step(...inputs[i])
        assert.deepEqual(snapshot(),frames[i],name+' '+seat+' replay tick '+i)
        compared++
      }
    }
    trials++
    return log
  }
  for(const [outcome,dots,credited,final,start] of sweep.trials) {
    const log=trial('sweep '+outcome+' '+dots,
      ()=>reset(dots,outcome==='whiff'?450:150),
      i=>[sweep.masks[i],outcome==='guard'?down|front:0],45,11,({f},i)=>{
        if(i!==9)return
        assert.equal(id(f),'jin.low_sweep')
        assert.equal(f.result,{hit:1,guard:2,whiff:0}[outcome])
        assert.equal(f.pending_record,record('jin.sun_wheel'))
        assert.equal(f.meter,credited)
        assert.equal(wasm.bs_cancel(addr,record('jin.sun_wheel')),Number(start>=0))
        assert.equal(wasm.bs_cancel(addr,record('jin.super')),0)
      })
    assert.equal(log.findIndex(({g})=>g.freeze>0),start)
    assert.ok(log.every(({f},i)=>f.meter===(i<9?dots:start>=0&&i>=start?final:credited)))
    if(start>=0)assert.equal(id(log[start].f),'jin.sun_wheel')
    else assert.equal(log.at(-1).f.record,0)
  }

  // The same Jab opens EX Wave on its hit. At 39 it cannot be purchased.
  for(const dots of [21,22]) {
    const masks=[lp,0,down,down|front,front|mp|hp]
    const log=trial('Jab EX '+dots,()=>reset(dots),i=>[masks[i]],40,7,({f},i)=>{
      if(i!==4)return
      assert.equal(f.meter,dots+18)
      assert.equal(wasm.bs_cancel(addr,record('jin.ex_wave')),Number(dots===22))
    })
    assert.equal(id(log[11].f),dots===22?'jin.ex_wave':'jin.jab')
    assert.equal(log.at(-1).f.meter,dots===22?0:39)
    assert.equal(log.filter(({f})=>f.shot_candidate).length,dots===22?2:0)
  }

  // Parry a released shot after recovery, then spend the reserved stock
  // while the defender and shot are stopped. Restore inside the flash.
  const log=trial('parry into flash',()=>reset(parry.dots,parry.distance),
    i=>[parry.owner[i],parry.defender[i]],105,55)
  for(const [tick,...expected] of parry.checkpoints) {
    const {g,f,t}=log[tick]
    assert.deepEqual([f.meter,t.meter,f.shot_ticks,f.shot_stop,t.stop,g.freeze,f.result],expected,'parry '+seat+' '+tick)
  }
  assert.ok(log[29].f.shot && !log[29].f.attack)
  assert.equal(log[42].f.stop,0)
  assert.equal(id(log[48].f),'jin.sun_wheel')
  assert.equal(log[48].f.action_ticks-log[42].f.action_ticks,6)
  assert.equal(log[48].t.action_ticks,log[42].t.action_ticks)
  for(let i=49;i<=60;i++) {
    assert.equal(log[i].g.frame,log[48].g.frame)
    assert.equal(log[i].g.sim_tick,i+1)
    assert.equal(log[i].f.action_ticks,log[48].f.action_ticks)
    assert.equal(log[i].t.action_ticks,log[48].t.action_ticks)
    assert.equal(log[i].f.age,1)
    assert.equal(log[i].f.sx,log[48].f.sx)
  }
  assert.equal(log[61].f.age,2)
  assert.ok(log[76].f.shot_candidate<0)
  assert.equal(log[76].f.outcome,0,'a later shot must not confirm Sun wheel')
  assert.equal(log.at(-1).f.record,0)

  // Moving into range late must not bank missed kicks for consecutive
  // action frames. The final pulse still launches on its own.
  for(const [actor,art,gap,ages] of [
    [jin,1,150,[6,11,16]], [jin,1,450,[16]],
    [rei,0,150,[7,12,17,22,27]], [rei,0,630,[26,27]]
  ]) {
    const keys=[down,front,down,front|(art?lk:lp)]
    const hits=trial('advancing art '+gap,()=>reset(art?80:100,gap,actor,art),
      i=>[keys[i]],85,26).filter(({f})=>f.result===4)
    assert.deepEqual(hits.map(({f})=>f.age),ages)
    assert.equal(hits.at(-1).t.knockdown,1)
  }

  // Closing the 40-dot EX purchase one dot below or exactly at the
  // reserve boundary leaves 79 or 80. Held buttons do not buy it twice.
  for(const actor of [jin,rei]) {
    const kit=payload.roster[actor]
    assert.deepEqual(kit.arts.map(a=>[a.command,a.cost,a.stocks,a.capacity]),
      [['236236P',100,1,100],['236236K',actor===jin?80:88,2,actor===jin?160:176]])
    for(const [art,choice] of kit.arts.entries()) {
      const masks=[down,down|front,front,down,down|front,front|(art?hk:hp)]
      const log=trial(choice.id,()=>reset(choice.capacity,150,actor,art),i=>[masks[i]],120,12)
      assert.equal(id(log[5].f),choice.id)
      assert.equal(log[5].g.freeze,12)
      assert.ok(log.slice(5).every(({f})=>f.meter===choice.capacity-choice.cost))
      assert.equal(log.filter(({f})=>f.result===4).length,payload.records[record(choice.id)].mechanics.hits)
      assert.equal(log.at(-1).f.attack,0)
      reset(choice.cost-1,150,actor,art)
      for(const mask of [...masks,0])assert.equal(step(mask).f.attack,0)
      reset(choice.capacity,150,actor,art)
      for(const mask of [...masks.slice(0,-1),front|(art?hp:hk)]) {
        const {g,f}=step(mask)
        assert.equal(g.freeze,0)
        assert.equal(f.meter,choice.capacity)
      }
    }
    for(const [direction,pairs,suffix] of [
      [front,[lp|mp,lp|hp,mp|hp],'ex_wave'],[back,[lk|mk,lk|hk,mk|hk],'ex_cyclone']
    ])for(const buttons of pairs)for(const spare of [-1,0]) {
      const reserved=kit.arts[1].cost+spare
      reset(reserved+kit.exCost,450,actor)
      step(down)
      step(down|direction)
      for(let i=0;i<6;i++) {
        const {f}=step(direction|buttons)
        assert.equal(id(f),kit.id+'.'+suffix)
        assert.equal(f.meter,reserved)
        assert.equal(f.previous,(right?flip(direction):direction)|buttons)
        assert.equal(f.pressed,i===0?buttons:0)
      }
      assert.equal(step().f.released,(right?flip(direction):direction)|buttons)
    }
  }
  reset(39)
  for(const mask of [down,down|front,front|mp|hp,0])assert.equal(step(mask).f.attack,0)
  reset(80)
  for(const mask of [down,down|front,front|mp|hk])assert.equal(step(mask).f.meter,80)
  // Hold LP before the final direction, then add HP. Only one press
  // is fresh, so this is a regular Wave even with 80 dots banked.
  reset(80)
  for(const mask of [lp,lp,down|lp,down|front|lp,front|lp|hp])step(mask)
  assert.equal(state()[seat].pending_record,record('jin.wave'))
  assert.equal(state()[seat].meter,98)

  // A live shot denies a second projectile even if enough meter remains.
  reset(160,950)
  const motion=[down,down|front,front|lp|mp]
  for(const mask of motion)step(mask)
  let owner
  for(let i=0;i<28;i++)owner=step().f
  assert.ok(owner.shot && !owner.attack)
  for(const mask of motion)owner=step(mask).f
  assert.equal(owner.attack,0)
  assert.equal(owner.meter,120)
  for(let i=0;i<34;i++)owner=step().f
  assert.equal(owner.shot,0)
  assert.equal(owner.shot_ticks,48)
  assert.equal(owner.meter,120)
}

// Configuration, refill, invalid selection, and snapshot-safe round carry.
wasm.bs_pair(ptr,jin,rei,2,150)
wasm.bs_arts(ptr,1,1)
assert.equal(state().p.meter,160)
wasm.bs_step(ptr,0)
wasm.bs_arts(ptr,0,0)
assert.deepEqual([state().p.art,state().cpu.art],[1,1])
wasm.bs_pair(ptr,sluice,wick,1,0)
wasm.bs_arts(ptr,1,-1)
assert.deepEqual([state().p.art,state().cpu.art],[0,0])
wasm.bs_pair(ptr,jin,rei,1,0)
wasm.bs_arts(ptr,1,1)
const initial=snapshot()
initial.state.p.meter=121
initial.state.cpu.meter=90
restore(initial)
for(let i=0;i<6100&&state().round===1;i++)wasm.bs_step2(ptr,0,0)
const round=state()
assert.deepEqual([round.round,round.p.art,round.cpu.art,round.p.meter,round.cpu.meter],[2,1,1,121,90])
wasm.bs_pair(ptr,jin,rei,1,0)
assert.deepEqual([state().p.art,state().cpu.art,state().p.meter,state().cpu.meter],[0,0,0,0])

// The Arcade adapter may use its internal command once it can afford a
// stock. It must invoke the selected art without waiting for a full bank.
for(const actor of [jin,rei]) {
  const choice=payload.roster[actor].arts[1]
  wasm.bs_pair(ptr,actor===jin?rei:jin,actor,1,0)
  wasm.bs_arts(ptr,0,1)
  const words=snapshot()
  words.state.cpu.meter=choice.cost
  restore(words)
  let g=state()
  while(!g.freeze && g.sim_tick<600) {
    const before=g.cpu.meter
    wasm.bs_step(ptr,0)
    g=state()
    if(g.freeze) {
      assert.ok(before>=choice.cost && before<choice.capacity)
      assert.equal(g.cpu.meter,before-choice.cost)
    }
  }
  assert.equal(id(g.cpu),choice.id)
}
console.log(trials+' mirrored meter trials, '+compared+' full-state replay comparisons, EX reserve, parry, flash and round carry passed')
