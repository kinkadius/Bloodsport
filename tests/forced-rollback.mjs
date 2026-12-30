// Two local peers in separate WebAssembly memories. A third plays the same
// match uninterrupted. Use --repro to export the uncorrected KO for replay.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {bytes,payload,matchSnapshots,compare} from './packaged.mjs'
import {runReplay,firstDivergence} from '../tools/replay.mjs'
import {rollbackDriver} from '../src/rollback.js'
import {eventTimeline} from '../src/events.js'

const module=new WebAssembly.Module(bytes)
const size=4*payload.match.reduce((n,[,kind])=>n+(kind==='i32'?1:payload.fighter.length),0)
const firstKO=527,ex=700,travel=716,parry=738,flash=746,avertedKO=1327,ko=1372,end=ko+120
const limit=12
const delays=new Map([[ex,limit],[travel,limit],[parry,8],[flash,limit],
  [avertedKO,limit],[ko,limit],[end-2,3]])
let report,compared=0

// Jin earns both stocks in round one. Back away, launch EX Wave and start
// Sun Wheel while Rei and the parried projectile are stopped. The late
// forward tap saves Rei from a lethal kick before the real finishing blow.
function recording(jin) {
  const wave=[8,10,2|16|4096],wheel=[8,10,2,8,10,2|32]
  const reflect=m=>(m&~3)|((m&1)<<1)|((m&2)>>1)
  const pairs=Array.from({length:end+1},(_,tick)=>{
    let a=2|(tick%40===39?16384:0),b=0
    if(tick>firstKO+120&&tick<ex-2)a=1
    if(tick>=ex-2&&tick<808)a=wave[tick-ex+2]??wheel[tick-flash+5]??0
    // Both streams change at each gap, including while actions are frozen.
    if(tick===ex||tick===flash)b=8
    if(tick===travel||tick===flash+2)a=b=8
    if(tick===parry){a=8;b=1}
    if(tick===avertedKO){a=0;b=1}
    if(tick===ko){a=0;b=16}
    if(tick>=end-2)a=b=16
    return jin===1?[a,b]:[reflect(b),reflect(a)]
  })
  const fighters=jin===1?['jin','rei']:['rei','jin']
  return {format:1,versions:payload.versions,setup:{fighters,arts:[1,1],mode:1,distance:0,seed:29},pairs}
}

function peer(remote,trace,clean,batches,visuals) {
  const wasm=new WebAssembly.Instance(module).exports
  wasm.__wasm_call_ctors?.()
  const ptr=wasm.blood_alloc(size,16)
  const snapshots=matchSnapshots(payload,wasm,ptr),timeline=eventTimeline()
  snapshots.restore(clean[0])
  let steps=0
  const driver=rollbackDriver({snapshots,timeline,remote,capacity:limit,clean:wasm.bs_clean,
    step(a,b){steps++;wasm.bs_step2(ptr,a,b);return snapshots.read()}})
  const confirmed=[snapshots.save()],published=[]
  const local=t=>trace.pairs[t][2-remote],other=t=>trace.pairs[t][remote-1]
  function check(result,status='ok') {
    assert.equal(result.status,status)
    assert.equal(result.next,snapshots.read().sim_tick)
    const next=confirmed.at(-1).tick
    assert.ok(result.confirmed>=next-1&&result.confirmed<result.next)
    const events=[]
    for(let t=next;t<=result.confirmed;t++) {
      const row=driver.inputs(t)
      assert.deepEqual([row.local,row.actual],[local(t),other(t)])
      const frame=driver.checkpoint(t+1),diff=compare(clean[t+1],frame)
      if(diff)assert.fail(JSON.stringify({diff,remote,inputs:row,setup:trace.setup,versions:trace.versions}))
      confirmed.push(frame)
      events.push(...batches[t])
      compared++
    }
    // Reordered and duplicate deliveries must preserve even an unchanged
    // confirmation boundary. No speculative cue or result may escape.
    assert.deepEqual(driver.checkpoint(result.confirmed+1),confirmed.at(-1))
    assert.deepEqual(result.events,events)
    assert.deepEqual(timeline.visuals(result.confirmed),visuals[result.confirmed])
    published.push(...result.events)
    return result
  }
  function advance(t,missing) {
    const r=check(driver.advance(local(t),missing?undefined:other(t)))
    assert.equal(r.next,t+1)
    if(!missing)assert.equal(r.confirmed,t)
    if(missing&&t===avertedKO&&trace.setup.fighters[remote-1]==='rei') {
      const frame=snapshots.save(),g=frame.state
      assert.deepEqual([g.phase,g.finish_rule,g.finish_tick,g.winner],[2,1,t,3-remote])
      assert.equal((remote===1?g.p:g.cpu).hp,0)
      assert.equal(r.confirmed,t-1)
      // Use the driver's actual held-key prediction and observed memory,
      // so this first difference can be reproduced from a fresh reset.
      const expected={...trace,pairs:trace.pairs.slice(0,t+1)}
      const actual=structuredClone(expected)
      actual.pairs[t][remote-1]=driver.inputs(t).predicted
      const diff=firstDivergence(expected,clean.slice(0,t+2),[...confirmed,frame],actual)
      assert.equal(diff.tick,t)
      report??=diff
    }
  }
  function correct(first,count) {
    const last=first+count-1
    const pair=t=>[t,other(t)]
    if(count===limit) {
      const stats=driver.stats(),before=snapshots.save()
      assert.deepEqual([stats.oldest,stats.lead],[first,limit])
      check(driver.advance(local(last+1)),'stalled')
      check(driver.receive([pair(first),pair(first-1)]),'too-old')
      assert.deepEqual(driver.stats(),stats)
      assert.deepEqual(snapshots.save(),before)
      assert.equal(driver.inputs(first).actual,null)
    }
    // Newest first. Duplicates arrive both before and after confirmation.
    const later=Array.from({length:count-1},(_,i)=>pair(last-i))
    const partial=check(driver.receive([...later,pair(last)]))
    assert.equal(partial.confirmed,first-1)
    const beforeReplay=steps
    const settled=check(driver.receive([pair(first)]))
    assert.deepEqual([settled.from,settled.depth,settled.confirmed],[first,count,last])
    assert.equal(steps-beforeReplay,count)
    assert.deepEqual(snapshots.save(),clean[last+1])
    assert.equal(check(driver.receive([pair(last),pair(first)])).from,null)
  }
  function done(delayed) {
    check(driver.advance(0,0),'terminal')
    const stats=driver.stats()
    assert.deepEqual([stats.confirmed,stats.lead,stats.maxDepth],[end,0,delayed?limit:0])
    assert.equal(steps,trace.pairs.length+stats.replaySteps)
    assert.equal(confirmed.length,clean.length)
    assert.deepEqual(snapshots.save(),clean.at(-1))
    assert.equal(new Set(published.map(e=>e.id)).size,published.length)
    return {stats,published}
  }
  return {advance,correct,done}
}

function match(jin,delayed) {
  const trace=recording(jin),clean=runReplay(trace)
  const timeline=eventTimeline(),batches=[],visuals=[]
  const owner=t=>clean[t+1].state[jin===1?'p':'cpu']
  const defender=t=>clean[t+1].state[jin===1?'cpu':'p']
  const spends=[]
  for(let t=0;t<=end;t++) {
    timeline.record(clean[t+1].state)
    batches.push(timeline.confirm(t))
    visuals.push(timeline.visuals(t))
    const spent=owner(t-1).meter-owner(t).meter
    if(spent>0)spends.push([t,spent])
  }
  assert.deepEqual(spends,[[ex,40],[flash,80]])
  assert.ok(owner(travel).shot&&owner(travel).sx!==owner(travel+1).sx)
  assert.ok(owner(flash).shot_stop>0&&defender(flash).stop>0)
  assert.deepEqual([clean[flash+1].state.freeze,clean[flash+13].state.freeze],[12,0])
  assert.deepEqual([clean[avertedKO+1].state.phase,defender(avertedKO).hp,owner(avertedKO).wins],[1,26,1])
  assert.deepEqual([clean.at(-1).state.phase,owner(end).wins],[3,2])

  const peers=[1,2].map(remote=>peer(remote,trace,clean,batches,visuals))
  for(let first=0;first<=end;) {
    const count=delayed?(delays.get(first)??1):1
    for(let t=first;t<first+count;t++)for(const p of peers)p.advance(t,count>1)
    if(count>1)for(const p of peers)p.correct(first,count)
    first+=count
  }
  const [a,b]=peers.map(p=>p.done(delayed))
  assert.deepEqual(a.published,b.published)
  assert.deepEqual(a.published.filter(e=>[5,6,7,8,14].includes(e.kind)).map(e=>[e.tick,e.kind,e.actor]),
    [[firstKO,7,jin],[708,6,jin],[parry+2,8,3-jin],[flash,5,jin],
      [avertedKO,8,3-jin],[ko,7,jin],[end,14,jin]])
  return [a.stats,b.stats].map(({rewinds,maxDepth,replaySteps})=>({rewinds,maxDepth,replaySteps}))
}

export function delayedMatch(jin) {
  return {trace:recording(jin),gaps:Object.fromEntries(delays),limit,avertedKO}
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const zero=match(1,false),left=match(1,true),right=match(2,true)
  const {expected,actual}=report.reproduction
  assert.deepEqual(firstDivergence(expected,runReplay(expected),runReplay(actual),actual),report)
  if(process.argv.includes('--repro'))console.log(JSON.stringify(report))
  else console.log('Forced local rollback',JSON.stringify({compared,zero,left,right,
    correction:report.tick,limit,extra:'stalled',expired:'too-old',recovered:true}))
}
