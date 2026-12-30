// Both players use absolute controls. Every wall setup is part of the
// recording, so even the corner trials can replay directly from bs_pair.
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {runReplay,firstDivergence} from '../tools/replay.mjs'
import {payload,ptr,restore,snapshot,wasm} from './packaged.mjs'

const left=1,right=2,down=8,lp=16,lk=32,mk=8192
const kits={
  sluice:{low:'sluice.heel_brake',jab:'sluice.stop_palm',grab:'sluice.lock_turn',
    lowTip:280,jabTip:200,lowTick:6,jabTick:3,walkTick:19,steps:70,speed:7},
  wick:{low:'wick.ankle_tap',jab:'wick.jab',grab:'wick.throw',
    lowTip:208,jabTip:176,lowTick:4,jabTick:2,walkTick:17,steps:46,speed:12}
}
const other=id=>id==='sluice'?'wick':'sluice'
const move=record=>payload.records[record]?.id

// Times within a script start at the first attack. Facing and player order
// are reversed together, exactly as if resetting with the seats exchanged.
function recording(id,route,gap,seat=0,wall=false) {
  const s=id==='sluice',k=kits[id]
  const forward=seat?left:right,back=3-forward
  const order=(a,b)=>seat?[b,a]:[a,b]
  const pairs=[]
  let distance=gap
  if(wall) {
    // Start 532 units from the wall plus half the reset gap. Leave enough
    // time for the other fighter to reach the wall and for taps to expire.
    distance=2*(gap+k.steps*k.speed-532)
    for(let t=0;t<100;t++)pairs.push(order(t<100-k.steps?0:forward,forward))
    for(let t=0;t<24;t++)pairs.push([0,0])
  }
  const start=pairs.length
  const setup={fighters:order(id,other(id)),arts:[0,0],mode:4,distance,seed:29}
  for(let t=0;t<64;t++) {
    let a=0,d=0
    switch(route) {
      case 'low': case 'crouch': case 'delay': case 'guard': case 'parry': case 'miss':
        if(t===0)a=down|(s?mk:lk)
        if(s) {
          const end=route==='delay'?17:16
          if(t===end-2)a=down
          if(t===end-1)a=down|forward
          if(t===end)a=forward|lp
        } else if(t===19&&['low','crouch'].includes(route))a=lp
        if(route==='parry')d=t===k.lowTick?down:0
        else if(route==='guard'||(route!=='miss'&&t>k.lowTick))d=down|forward
        else if(route==='crouch')d=down|back // exposed crouch, no down tap
        break
      case 'throw': case 'early': case 'tech': {
        const press=k.walkTick+(route==='early'?1:3)
        if(t===0)a=lp
        if(t>=k.walkTick&&t<press)a=forward
        if(t===press)a=lp|lk
        d=route==='tech'&&t===press+3?lp|lk:down|forward
        break
      }
      case 'punish': case 'reach':
        a=t===0?lp:down|back
        if(t===k.jabTick)d=down
        if(t===k.jabTick+17)d=route==='reach'?down|lk:lp
        break
      case 'jab-miss':
        if(t===0)a=lp
        break
      case 'knee':
        a=[lp,0,0,forward,down,down|forward|lk][t]||0
        if(t>k.jabTick)d=down|forward
        break
      default:throw new Error('Unknown route '+route)
    }
    pairs.push(order(a,d))
  }
  return {format:1,versions:payload.versions,setup,pairs,seat,route,gap,start}
}

// Shared with the offline browser's Drive dummy and Fight clip test.
export function practiceTakes() {
  return Object.keys(kits).flatMap(id=>['low','throw','punish'].map(route=>recording(id,route,144)))
}

// Restore before every attempted response, then advance the untouched
// continuation by one neutral pair. Report actual starts, never queued inputs.
function replies(base,tick) {
  const first={p:{},cpu:{}}
  for(let t=tick+1;t<=tick+120;t++) {
    for(const side of ['p','cpu']) {
      const f=base.state[side],r=first[side]
      const forward=f.side===1?right:left,back=3-forward
      const jab=kits[payload.roster[f.id].id].jab
      for(const [name,keys,started] of [
        ['guard',back,q=>q.guard&&!q.crouch],
        ['lowGuard',back|down,q=>q.guard&&q.crouch],
        ['jab',lp,q=>q.age===1&&move(q.record)===jab],
        ['walk',forward,q=>q.walk>f.walk],
        ['throw',lp|lk,q=>q.throw_phase===1&&q.throw_age===1]
      ]) {
        if(r[name]!==undefined)continue
        restore(base)
        wasm.bs_step2(ptr,side==='p'?keys:0,side==='cpu'?keys:0)
        if(started(snapshot().state[side]))r[name]=t
      }
    }
    restore(base)
    wasm.bs_step2(ptr,0,0)
    base=snapshot()
    for(const side of ['p','cpu'])if(base.state[side].throwable)first[side].throwable??=t
    if(Object.values(first).every(r=>Object.keys(r).length===6)) {
      for(const r of Object.values(first)) {
        assert.equal(r.guard,r.lowGuard)
        assert.equal(r.jab,r.walk)
        assert.equal(r.jab,r.throw)
      }
      return first
    }
  }
  assert.fail('Incomplete neutral response trial '+JSON.stringify(first))
}

// First ordinary attack by the opener, first guard and first ordinary
// attack by the defender. Each value is an input tick in the exchange.
const windows={
  'sluice.heel_brake':{hit:[38,34,35],crouch:[38,35,36],guard:[38,7,33],parry:[48,7,23],whiff:[29,11,11]},
  'wick.ankle_tap':{hit:[19,20,21],crouch:[19,20,21],guard:[19,5,17],parry:[35,5,21],whiff:[15,6,6]},
  'sluice.stop_palm':{guard:[19,4,17],parry:[34,4,20],whiff:[14,7,7]},
  'wick.jab':{hit:[17,19,20],guard:[17,3,16],parry:[33,3,19],whiff:[13,5,5]}
}

function trials() {
  const rows=[]
  for(const [id,k] of Object.entries(kits))for(const seat of [0,1])for(const wall of [false,true]) {
    const add=(route,gap)=>rows.push(recording(id,route,gap,seat,wall))
    for(const gap of [144,k.lowTip])for(const route of ['low','crouch','guard','parry'])add(route,gap)
    for(const gap of [144,k.jabTip])for(const route of ['throw','punish'])add(route,gap)
    add('miss',k.lowTip+1)
    add('jab-miss',k.jabTip+1)
    add('tech',144)
    if(wall)add('early',144)
    if(id==='sluice') {
      add('reach',200)
      if(!wall) {
        add('low',215)
        add('low',216)
        add('delay',215)
        add('crouch',225)
        add('crouch',226)
      }
    } else {
      add('knee',144)
      add('low',wall?176:166)
      add('low',wall?177:167)
    }
  }
  return rows
}

// Use an explicit expectation for each attempted move, including misses.
// A whiff is sampled on the last active tick. Ask about the resulting
// recovery only after proving the attack ran without any contact.
function expected(take) {
  const {route,gap,seat,start,setup}=take
  const id=setup.fighters[seat],k=kits[id],s=id==='sluice',wall=start>0
  const jab=[k.jab,0,k.jabTick]
  const low=[k.low,0,k.lowTick]
  switch(route) {
    case 'low': case 'delay': case 'crouch': {
      const first=[...low,'hit']
      if(!s) {
        const reaches=gap<=(wall?176:166)
        return [first,[k.jab,19,reaches?21:23,reaches?'guard':'whiff']]
      }
      const delayed=route==='delay'?1:0
      const arrival=wall?(gap===144?25:38):
        ({144:26,215:33,216:34,225:34,226:35,280:40})[gap]+delayed
      const combo=gap<=(route==='crouch'?225:215)&&!delayed
      return [first,['sluice.spillway',16+delayed,arrival,combo?'hit':'guard']]
    }
    case 'guard': case 'parry':return [[...low,route]]
    case 'miss':return [[k.low,0,s?10:5,'whiff']]
    case 'jab-miss':return [[k.jab,0,s?6:4,'whiff']]
    case 'punish': case 'reach': {
      const miss=s&&gap===200&&route==='punish'
      const reply=route==='reach'?'wick.ankle_tap':kits[other(id)].jab
      return [[...jab,'parry'],[reply,k.jabTick+17,miss||route==='reach'?24:22,miss?'whiff':'hit']]
    }
    case 'throw': case 'early': case 'tech': {
      const press=k.walkTick+(route==='early'?1:3)
      const missed=route==='early'||(s&&gap===200)
      return [[...jab,'guard'],[k.grab,press,press+2,missed?'whiff':'catch']]
    }
    case 'knee':return [[...jab,'hit'],['wick.rising_knee',7,11,'hit']]
  }
}

function verify(take) {
  const {setup,gap,seat,route,start}=take
  const id=setup.fighters[seat],k=kits[id],s=id==='sluice'
  const a=seat?'cpu':'p',d=seat?'p':'cpu'
  const frames=runReplay(take)
  const saved=JSON.parse(JSON.stringify(take))
  const at=t=>frames[start+t+1].state
  const plan=expected(take)
  const checkpoint=frames[start+plan[0][2]+1]
  for(const from of [undefined,checkpoint]) {
    const replay=runReplay(saved,from)
    assert.equal(firstDivergence(take,frames.slice(from?.tick??0),replay),null)
  }
  assert.equal(Math.abs(at(-1)[a].x-at(-1)[d].x),gap)
  if(start)assert.equal(at(-1)[d].x,seat?108:1172)
  const starts=[],events=[]
  for(let i=1;i<frames.length;i++) {
    const g=frames[i].state,t=i-1-start
    for(const [index,f] of [g.p,g.cpu].entries()) {
      const mask=take.pairs[i-1][index]
      assert.equal(f.previous,mask)
      assert.equal(f.history_0,mask|(f.input_dir<0?32768:0))
      if(f.age===1&&!f.stopped)starts.push([move(f.record),t])
      if(f.throw_phase===1&&f.throw_age===1)starts.push([kits[setup.fighters[index]].grab,t])
    }
    for(let j=0;j<g.event_count;j++)events.push([t,g['event_'+j]&31])
  }
  assert.deepEqual(starts,plan.map(([name,t])=>[name,t]))
  const expectedEvents=[]
  const outcomes=plan.map(([name,begin,t,result])=>{
    const who=name.startsWith(id+'.')?a:d,victim=who===a?d:a
    const g=at(t),f=g[who],v=g[victim]
    const grab=name===k.grab
    const record=payload.records.find(m=>m?.id===name)
    if(grab)assert.equal(f.throw_age,3)
    else assert.equal(move(at(begin)[who].record),name)
    if(result==='whiff'||grab) {
      const active=record.phases.find(p=>p.kind==='active')
      assert.equal(t-begin,active.to-1)
      if(!grab)assert.ok(f.run>0)
    }
    if(record.projectile) {
      assert.ok(at(begin+9)[who].shot_ticks===0)
      expectedEvents.push([begin+9,6])
      assert.ok(f.shot_candidate<0)
    }
    if(result==='catch') {
      assert.equal(f.throw_candidate,1)
      assert.equal(v.tech_allowed,1)
      expectedEvents.push([t,10],route==='tech'?[t+1,11]:[t+6,12])
    } else if(result!=='whiff') {
      const code={hit:1,guard:2,parry:8}[result]
      expectedEvents.push([t,code])
      assert.equal(f.result,code)
    }
    // A catch changes the target to the held pose before body sampling.
    const victimLow=grab?at(t-1)[victim].crouch:v.pre_crouch
    const spacing=Math.abs(f.pre_x-v.pre_x)
    if(grab) {
      const inRange=spacing<=(s?161:155)
      assert.equal(inRange,route==='early'||result==='catch')
      assert.equal(v.protection>0,route==='early')
    }
    return {move:name,actor:who,begin,tick:t,result,spacing,
      posture:[f.pre_crouch,victimLow].map(n=>n?'crouch':'stand'),
      cancel:move(f.legal)??null,combo:f.combo,protection:v.protection,
      hp:[f.hp,v.hp],meter:[f.meter,v.meter],stop:[f.stop,v.stop],stun:[f.stun,v.stun],
      replies:replies(frames[start+t+1],t)}
  })
  assert.deepEqual(events,expectedEvents)
  const [first,next]=outcomes
  assert.equal(first.spacing,gap)
  const r=first.replies
  const window=windows[first.move][route==='crouch'?'crouch':first.result]
  assert.deepEqual([r[a].guard,r[a].jab,r[d].guard,r[d].jab],[window[0],...window])
  if(first.move===k.low) {
    assert.equal(first.posture[1],['crouch','parry','guard'].includes(route)?'crouch':'stand')
    assert.equal(first.cancel,s&&first.result==='hit'?'sluice.spillway':null)
    if(next&&s) {
      assert.equal(next.combo,next.result==='hit'?2:1)
      assert.equal(next.result==='hit',next.tick<r[d].lowGuard)
    } else if(next) {
      assert.equal(next.begin,r[a].jab)
      assert.equal(next.result==='guard',next.spacing<=176)
    }
  } else if(first.result==='guard') {
    assert.equal(r[a].walk,k.walkTick)
    assert.equal(r[d].throwable,s?23:22)
    if(next.result==='catch') {
      const after=at(next.tick+(route==='tech'?1:6))
      if(route==='tech')assert.equal(after[d].throw_phase,5)
      else assert.equal(after[d].knockdown,1)
    }
  } else if(first.result==='parry') {
    assert.equal(next.begin,r[d].jab)
    assert.ok(next.tick<r[a].guard)
  } else if(route==='knee') {
    assert.equal(first.cancel,next.move)
    assert.equal(next.combo,2)
  }
  return {...take,events,outcomes}
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const rows=trials().map(take=>{
    try {return verify(take)}
    catch(e) {console.error(JSON.stringify(take));throw e}
  })
  // Compare role-relative observations as well as the full per-tick
  // replay of each individual recording. Odd gaps can offset world X.
  const byRole=seat=>rows.filter(r=>r.seat===seat).map(r=>
    r.outcomes.map(({actor,replies,...outcome})=>({
      ...outcome,initiator:actor===(seat?'cpu':'p'),
      replies:seat?[replies.cpu,replies.p]:[replies.p,replies.cpu]
    })))
  assert.deepEqual(byRole(0),byRole(1))
  if(process.argv.includes('--export')) {
    const dir=new URL('../.tools/',import.meta.url)
    mkdirSync(dir,{recursive:true})
    writeFileSync(new URL('matrix.json',dir),JSON.stringify({rows})+'\n')
  }
  console.log(rows.length,'starter exchanges,',rows.reduce((n,r)=>n+r.outcomes.length,0),
    'reply probes, mirrored seats, center and wall replays passed')
}
