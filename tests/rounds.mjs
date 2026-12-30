// Seed only the starting state. Both players, all contacts and the full
// intermission then run through the packaged two-input step.
import assert from 'node:assert/strict'
import {wasm,ptr,payload,state,snapshot,restore} from './packaged.mjs'

const [jin,rei]=['jin','rei'].map(id=>payload.roster.findIndex(f=>f.id===id))
const left=1,lp=16,lk=32,full=99*54
const pair=(a=0,b=0)=>wasm.bs_step2(ptr,a,b)
const reset=(mode=1)=>wasm.bs_pair(ptr,jin,rei,mode,0)
const resources=g=>[g.p.hp,g.cpu.hp,g.p.meter,g.cpu.meter,g.p.art,g.cpu.art]
const score=g=>[g.p.wins,g.cpu.wins]
// Keep the actor and kind. The upper bits locate a contact on screen.
const events=g=>Array.from({length:g.event_count},(_,i)=>g['event_'+i]&127)
const ko=1,time=2,doubleKO=3,tiedTime=4

// Every count spans exactly 54 live updates, including the first and last.
reset()
const fresh=snapshot()
for(let remaining=full;remaining>=0;remaining--) {
  const g=state()
  assert.equal(g.ticks,remaining)
  assert.equal(wasm.bs_count(g.ticks),Math.ceil(remaining/54))
  assert.equal(g.phase,remaining?1:2)
  if(remaining)pair()
}
assert.deepEqual([state().finish_rule,state().finish_tick],[tiedTime,full-1])

// A shared stop and super flash both pause the final timer unit. A single
// stopped fighter does not. Practice and recorded trials have no time limit.
for(const flash of [false,true]) {
  reset()
  wasm.bs_arts(ptr,1,1)
  const setup=snapshot()
  setup.state.p.meter=81
  setup.state.ticks=flash?5:6
  setup.state.cpu.x=setup.state.p.x+150
  restore(setup)
  for(const mask of flash?[8,2,8,2|lk]:[lp,0,0,0,0])pair(mask)
  assert.equal(flash?state().freeze:state().p.stop,flash?12:6)
  for(let i=0;i<(flash?12:6);i++) {
    pair()
    assert.deepEqual([state().ticks,state().phase],[1,1])
  }
  pair()
  assert.deepEqual([state().ticks,state().finish_rule],[0,flash?tiedTime:time])
  if(flash)assert.equal(state().p.meter,1)
}
for(const mode of [1,2,3,4]) {
  reset(mode)
  const setup=snapshot()
  setup.state.p.stop=1
  setup.state.ticks=1
  restore(setup)
  pair()
  assert.deepEqual([state().phase,state().ticks],mode===1?[2,0]:[1,1])
}

let comparisons=0
function trial(name,{life,jabs,ticks=5,decider=false,rule,winner,remaining,correct=false}) {
  reset()
  wasm.bs_arts(ptr,1,1)
  const clean=state(),start=snapshot(),s=start.state
  const previousWins=decider?1:0
  s.round=decider?3:1
  s.ticks=ticks
  s.frame=full-ticks
  s.sim_tick=start.tick=(s.round-1)*(full+120)+s.frame
  Object.assign(s.p,{x:550,hp:life[0],meter:101,wins:previousWins})
  Object.assign(s.cpu,{x:700,hp:life[1],meter:109,wins:previousWins})
  restore(start)

  // Jin's jab starts one update earlier so both can hit on the fifth.
  // Feed commands during the break to catch leaks into the next round.
  const inputs=Array.from({length:125},(_,i)=>i>=5?[8|lp,4|lk]:
    [i===0&&jabs[0]?lp:0,i===1&&jabs[1]?lp:0])
  const frames=[start]
  for(const keys of inputs) {
    pair(...keys)
    frames.push(snapshot())
  }
  const wins=[previousWins,previousWins]
  if(winner)wins[winner-1]++
  const finish=start.tick+4,terminal=wins.includes(2)
  const decision=frames[5].state
  assert.deepEqual(events(decision),[...(jabs[0]?[33]:[]),...(jabs[1]?[65]:[]),32*winner+7],name)
  for(let i=5;i<125;i++) {
    const g=frames[i].state
    assert.deepEqual([g.phase,g.round,g.finish,g.sim_tick,g.ticks],[2,s.round,125-i,start.tick+i,ticks-5],name)
    assert.deepEqual([g.finish_rule,g.finish_tick,g.winner],[rule,finish,winner],name)
    assert.deepEqual(resources(g),[...remaining,1,1],name)
    assert.deepEqual(score(g),wins,name)
    if(i>5)assert.equal(g.event_count,0,name)
  }
  const end=frames.at(-1).state
  if(terminal) {
    assert.deepEqual([end.phase,end.round,end.finish,end.sim_tick],[3,s.round,0,finish+121],name)
    assert.deepEqual([end.finish_rule,end.finish_tick,end.winner],[rule,finish,winner],name)
    assert.deepEqual(events(end),[32*winner+14],name)
    assert.deepEqual(resources(end),resources(decision),name)
    assert.deepEqual(score(end),wins,name)
    pair(lp,lk)
    wasm.bs_step(ptr,lp)
    assert.deepEqual(state(),end,name+' terminal state is inert')
  } else {
    // Compare every field to a fresh pair plus only the permitted carry.
    clean.round=s.round+1
    clean.sim_tick=finish+121
    Object.assign(clean.p,{meter:remaining[2],wins:wins[0]})
    Object.assign(clean.cpu,{meter:remaining[3],wins:wins[1]})
    assert.deepEqual(end,clean,name+' next round')
  }
  if(correct) {
    // A late guard replaces the predicted P2 match win with a draw.
    // The original trace must still reproduce its own result afterward.
    restore(frames[4])
    pair(left,0)
    const guarded=state()
    assert.deepEqual(events(guarded),[66,7])
    assert.deepEqual([guarded.finish_rule,guarded.winner,...score(guarded)],[tiedTime,0,1,1])
    for(const keys of inputs.slice(5))pair(...keys)
    const next=state()
    assert.deepEqual([next.phase,next.round,...score(next),next.event_count],[1,4,1,1,0])
    assert.deepEqual(resources(next),[1000,1000,101,117,1,1])
  }
  for(const from of [0,4,65,124]) {
    restore(frames[from])
    for(let i=from;i<inputs.length;i++) {
      pair(...inputs[i])
      assert.deepEqual(snapshot(),frames[i+1],name+' replay from '+from+' at '+i)
      comparisons++
    }
  }
  reset()
  assert.deepEqual(snapshot(),fresh,name+' new match')
}

trial('KO',{life:[700,1],jabs:[1,0],ticks:full,rule:ko,winner:1,remaining:[700,0,119,121]})
trial('KO on expiry',{life:[1,1],jabs:[0,1],decider:true,rule:ko,winner:2,remaining:[0,1,113,127],correct:true})
trial('one HP lead',{life:[443,442],jabs:[0,0],rule:time,winner:1,remaining:[443,442,101,109]})
trial('last hit reverses lead',{life:[487,443],jabs:[0,1],decider:true,rule:time,winner:2,remaining:[442,443,113,127]})
trial('equal time',{life:[443,443],jabs:[0,0],decider:true,rule:tiedTime,winner:0,remaining:[443,443,101,109]})
trial('double KO',{life:[1,1],jabs:[1,1],ticks:full,rule:doubleKO,winner:0,remaining:[0,0,131,139]})
trial('trade on expiry',{life:[1,1],jabs:[1,1],decider:true,rule:doubleKO,winner:0,remaining:[0,0,131,139]})
console.log('Round clock, KO, time, draws, resource carry, fresh reset and '+comparisons+' replay comparisons passed')
