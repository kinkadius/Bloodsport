// Run the compiled fixture in both seats, without altering the shared build.
// Add --stage .tools/air-test to retain a new checkout for browser checks.
import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve, sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {decode, encode, frameReadout, simulation} from '../data/records.mjs'
import {buildFixture, buttons} from './air-fixture.mjs'

const keep = process.argv[2]==='--stage'
assert.ok(keep ? process.argv.length===4 : process.argv.length===2, 'Usage: node tests/air-actions.mjs [--stage .tools/new-directory]')
const root = keep ? resolve(process.argv[3]) : mkdtempSync(join(tmpdir(),'bloodsport-air-'))
if (keep) {
  assert.ok(root.startsWith(resolve('.tools')+sep))
  mkdirSync(resolve('.tools'),{recursive:true})
  mkdirSync(root)
}
try {
  buildFixture(root)
  const book = decode(readFileSync(join(root,'characters/rill/moves.json'),'utf8'))
  const game = await import(pathToFileURL(join(root,'tests/packaged.mjs')))
  checkCodec(book)
  verify(game)
  if (keep) console.log('Fixture retained at',join(root,'Bloodsport.html'))
} finally {
  if (!keep) rmSync(root,{recursive:true,force:true})
}

function checkCodec(book) {
  assert.deepEqual(decode(encode(book)),book)
  const action = book.moves.find(m=>m.id==='rill.personal')
  assert.deepEqual(simulation(action).runs,[])
  assert.equal(simulation(action).bloodMove,null)
  assert.equal(frameReadout(action),'Personal Action · action F1–12 · act F13')
  for (const [id,edit,error] of [
    ['air_lp',m=>m.input.posture='standing',/airborne/],
    ['air_lp',m=>m.input.command='5LP',/airborne/],
    ['air_lp',m=>m.input.command='8P',/airborne/],
    ['personal',m=>m.input.posture='crouching',/standing/],
    ['personal',m=>m.input.command='5LP',/personal action/],
    ['personal',m=>m.phases.push({kind:'recovery',from:12,to:13}),/timeline/],
    ['personal',m=>m.shapes.push(book.moves[0].shapes[0]),/attack shapes/],
    ['personal',m=>m.projectile={speed:5,lifetime:10},/projectile/],
    ['personal',m=>m.outcomes.damage=1,/contact effects/],
    ['personal',m=>m.resources.hit=2,/contact effects/]
  ]) {
    const draft = structuredClone(book)
    edit(draft.moves.find(m=>m.id==='rill.'+id))
    assert.throws(()=>encode(draft),error)
    assert.throws(()=>decode(JSON.stringify(draft)),error)
  }
}

function verify({wasm,ptr,payload,snapshot,bytes,matchSnapshots}) {
  const module = new WebAssembly.Module(bytes)
  const roster = id=>payload.roster.findIndex(f=>f.id===id)
  const probe = wasm.blood_alloc(payload.probe.length*4,16)
  const size = payload.match.reduce((n,[,type])=>n+(type==='i32'?1:payload.fighter.length),0)
  let restores = 0, comparisons = 0

  function trial(side,actor,keys,ticks,distance=150) {
    const order = (a,b)=>side?[b,a]:[a,b]
    const pair = t=>order(keys[t]||0,0)
    wasm.bs_pair(ptr,...order(roster(actor),roster(actor==='wick'?'rill':'wick')),4,distance)
    const frames = []
    for (let t=0; t<ticks; t++) {
      wasm.bs_step2(ptr,...pair(t))
      const save = snapshot()
      const [a,b] = order(save.state.p,save.state.cpu)
      wasm.bs_probe(probe,ptr+side*payload.fighter.length*4)
      const words = new Int32Array(wasm.memory.buffer,probe,payload.probe.length)
      const box = Object.fromEntries(payload.probe.map((field,i)=>[field,words[i]]))
      frames.push({a,b,save,box,move:payload.records[a.record]})
    }
    function replay(...ticks) {
      for (const start of ticks) {
        const w = new WebAssembly.Instance(module).exports
        w.__wasm_call_ctors?.()
        const p = w.blood_alloc(size*4,16)
        const copy = matchSnapshots(payload,w,p)
        copy.restore(JSON.parse(JSON.stringify(frames[start-1].save)))
        restores++
        for (let i=start; i<frames.length; i++) {
          w.bs_step2(p,...pair(i))
          assert.equal(copy.compare(frames[i].save,copy.save()),null)
          comparisons++
        }
      }
    }
    return {frames,replay}
  }

  for (const side of [0,1]) {
    const play = (keys,ticks=1)=>trial(side,'rill',keys,ticks).frames
    // Press at takeoff or after five neutral samples. Both are airborne.
    for (const press of [3,6]) for (const [i,[button,mask]] of Object.entries(buttons).entries()) {
      const {frames,replay} = trial(side,'rill',{0:4,[press]:mask},55)
      assert.deepEqual([frames[2].a.pre_jump,frames[2].a.y,frames[3].a.y],[1,0,20])
      const {a,move} = frames[press]
      assert.equal(move.id,'rill.air_'+button.toLowerCase())
      assert.deepEqual([a.dir,a.age,a.strength,a.air_attack,a.previous],[side?-1:1,1,1+i%3,1,mask])
      const [active] = simulation(move).runs
      const hit = frames[press+active.from]
      assert.equal(hit.a.pose,[4,4,9,6,6,6][i])
      assert.equal(frames.filter(f=>f.a.result).length,1)
      assert.deepEqual([hit.a.result,hit.a.stop,hit.b.hp],[1,move.outcomes.hitstop,1000-move.outcomes.damage])
      for (const {a,box} of frames) {
        const live = a.record && a.age>active.from && a.age<=active.to
        assert.equal(a.run,live?1:0)
        for (const key of ['x','y','width','height']) assert.equal(box[key],live?active[key]:0)
        if (a.record) {
          assert.ok(a.y>0)
          const cue = move.cues.findLast(c=>c.tick<a.age)
          if (cue.pose!==undefined) assert.equal(a.pose,cue.pose)
        }
      }
      const landing = frames.findIndex(f=>f.a.landing)
      assert.ok(landing>press && landing+3<frames.length)
      assert.deepEqual(frames.slice(landing,landing+4).map(f=>f.a.landing),[3,2,1,0])
      assert.equal(frames[landing].a.record,0)
      assert.equal(frames[landing].a.air_attack,0)
      const last = frames.findLastIndex(f=>f.a.record)
      assert.equal(last,Math.min(landing-1,press-1+simulation(move).duration+move.outcomes.hitstop))
      replay(press,hit.save.tick,landing,landing+1)
    }

    for (const [mask,id] of [[16,'stop_palm'],[4096,'ground_hp'],[16384,'ground_hk']])
      assert.equal(play([mask])[0].move.id,'rill.'+id)
    assert.equal(play([8|20480])[0].move.id,'rill.gate_lift')
    assert.equal(play({0:4,6:8|8192},7)[6].move.id,'rill.air_mk')
    assert.equal(play({0:4,6:4|16},7)[6].move.id,'rill.air_lp')
    assert.equal(play({0:4,6:20480},7)[6].move.input.posture,'airborne')
    // A buffered MP during HK recovery must never become a grounded 8MP.
    const late = play({0:4,6:16384,47:2048},58)
    assert.equal(payload.records[late[47].a.pending_record].id,'rill.air_mp')
    assert.ok(late[48].a.ttl>3 && late.slice(48).every(f=>f.a.record===0))
    for (const actor of ['jin','rei']) for (const press of [3,6]) {
      const air = trial(side,actor,{0:4,[press]:16},press+1).frames[press]
      assert.equal(air.move.id,actor+'.jab')
      assert.equal(air.a.air_attack,1)
    }

    const quiet = trial(side,'rill',{0:20480},14)
    for (const [t,{a,b,move,box,save}] of quiet.frames.entries()) {
      assert.equal(move?.id,t<12?'rill.personal':undefined)
      assert.equal(a.age,t<12?t+1:0)
      assert.deepEqual([a.run,a.contact,a.result,a.outcome,a.stop,b.stop,b.stun,b.hp,save.state.event_count],
        [0,0,0,0,0,0,0,1000,0])
      assert.ok(Object.values(box).every(n=>n===0))
    }
    quiet.replay(5)
    const strike = trial(side,'wick',{0:20480},23)
    assert.equal(strike.frames[0].move.id,'wick.personal')
    assert.equal(strike.frames[2].a.result,1)
    assert.equal(strike.frames[2].b.hp,972)
    strike.replay(2,3)
  }
  console.log('All six air normals and both personal actions passed in both seats,',restores,
    'fresh restores and',comparisons,'matching checkpoints')
}
