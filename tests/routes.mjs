// Acceptance trials use only the published Practice reset and two masks.
// Each pair is replayed from reset and from a snapshot inside the route.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
import {wasm, ptr, state, payload, snapshot, restore, bytes} from './packaged.mjs'

const path = new URL('traces/routes.json', import.meta.url)
const down = 8, lp = 16, lk = 32, mp = 2048, mk = 8192
const [brake,spillway,matchstep,flintJab,risingKnee] = [
  'sluice.heel_brake','sluice.spillway','wick.matchstep','wick.jab','wick.rising_knee'
].map(id=>payload.records.findIndex(m=>m?.id===id))
const report = {
  wasm_sha256: createHash('sha256').update(bytes).digest('hex'),
  reset: 'bs_pair with both slots using the trial kit in Practice',
  inputs: ['repeat', 'P1', 'P2'],
  checkpoints: ['input tick (0-based)', 'record', 'age (F)', 'run', 'result', 'outcome',
    'next legal target', 'combo', 'damage', 'attacker stop', 'defender stop', 'shot age'],
  trials: []
}

function trial(name, book, side, run) {
  const inputs = [], frames = [], checkpoints = []
  const id=payload.roster.findIndex(f=>f.book===book)
  const start = () => wasm.bs_pair(ptr,id,id,2,id<0?112:payload.roster[id].spacing)
  start()
  assert.equal(state()[side].book, book)
  const front = side === 'p' ? 2 : 1
  function step(a = 0, b = 0, count = 1) {
    const [p1,p2] = side === 'p' ? [a,b] : [b,a]
    const last = inputs.at(-1)
    if (last && last[1] === p1 && last[2] === p2) last[0] += count
    else inputs.push([count,p1,p2])
    for (let i = 0; i < count; i++) {
      wasm.bs_step2(ptr, p1, p2)
      frames.push(snapshot())
    }
    return state()[side]
  }
  function log() {
    const g = state(), a = g[side], b = g[side === 'p' ? 'cpu' : 'p']
    checkpoints.push([g.sim_tick-1, a.record, a.age, a.run, a.result, a.outcome,
      a.legal, a.combo, a.damage, a.stop, b.stop, a.shot_ticks])
    return a
  }
  run(step, log, front)

  const pairs = inputs.flatMap(([n,p1,p2]) => Array.from({length:n}, () => [p1,p2]))
  assert.equal(frames.length, pairs.length)
  const stop = checkpoints.find(row => row[9] > 0)
  const resume = stop ? stop[0] + 1 : Math.floor(pairs.length / 2)
  for (const from of [0,resume]) {
    if (from === 0) start()
    else restore(frames[from-1])
    for (let i = from; i < pairs.length; i++) {
      wasm.bs_step2(ptr, ...pairs[i])
      assert.deepEqual(snapshot(), frames[i], name+' '+side+' replay at '+i)
    }
  }
  report.trials.push({name, book, side, inputs, checkpoints})
}

for (const side of ['p','cpu']) {
  for (const [outcome, result] of Object.entries({hit:1, guard:2, parry:8, whiff:0})) {
    trial('heel-'+outcome, 4, side, (step, log, front) => {
      if (outcome === 'whiff') step(3-front, 0, 34)
      step(down | mk)
      step(0, 0, 3)
      step(down)
      step(down | front)
      const response = result === 2 ? front | down : result === 8 ? down : 0
      const heel = step(front | lp, response)
      log()
      assert.deepEqual([heel.record,heel.age,heel.run,heel.buffer,heel.result,heel.legal],
        [brake,7,1,spillway,result,result === 1 ? spillway : 0])
      step(0, front, heel.stop+1)
      const next = log()
      if (result === 1) {
        assert.equal(next.record, spillway)
        step(0, front, 9)
        assert.equal(log().shot_ticks, 0)
        step(0, front, 2)
        const wave = log()
        assert.deepEqual([wave.shot_candidate,wave.shot_ticks,wave.combo,wave.damage], [-(8+spillway),2,2,136])
      } else {
        assert.equal(next.record, brake)
        for (let n = 0; n < 22; n++) assert.notEqual(step().record, spillway)
        assert.equal(log().record, 0)
      }
    })
  }

  // Complete the motion during stop, then slide only the final LP.
  for (const tick of [13,14]) {
    trial('heel-confirm-tick-'+tick, 4, side, (step, log, front) => {
      step(down | mk)
      step(0, 0, 6)
      assert.equal(log().legal, spillway)
      step(down, front)
      step(down | front, front)
      step(front, front)
      step(0, front, 6 + tick - 7)
      assert.equal(log().age, tick)
      step(lp, front)
      const follow = log()
      assert.equal(follow.record, tick === 13 ? spillway : brake)
      if (tick === 13) {
        step(0, front, 11)
        assert.equal(log().combo, 2)
      }
    })
  }

  for (const frame of [27,28]) {
    trial('matchstep-jab-F'+frame, 5, side, (step, log, front) => {
      step(down)
      step(down | front)
      step(front | mk)
      step(0, 0, 9)
      const elbow = log()
      assert.deepEqual([elbow.record,elbow.age,elbow.result,elbow.legal], [matchstep,10,1,0])
      step(0, front, 6 + 15)
      assert.equal(log().age, 25)
      step(0, front, frame-26)
      assert.equal(log().record, 0)
      step(lp, front)
      step(0, front, 2)
      const jab = log()
      assert.deepEqual([jab.record,jab.age,jab.result,jab.legal],
        frame === 27 ? [flintJab,3,1,risingKnee] : [flintJab,3,2,0])
      if (frame === 27) {
        step(front, front)
        step(down, front)
        step(down | front | lk, front)
        step(0, front, 6)
        const knee = log()
        assert.deepEqual([knee.record,knee.age,knee.combo,knee.damage], [risingKnee,5,3,174])
      }
    })
  }

  for (const tick of [11,12,13,14]) {
    trial('skip-pin-tick-'+tick, 1, side, (step, log) => {
      step(mp)
      step(0, 0, 5)
      const first = log()
      assert.deepEqual([first.age,first.run,first.legal,first.combo], [6,1,0,1])
      step(down | lk)
      step(0, 0, 3)
      for (let age = 8; age <= 10; age++) {
        step()
        const gap = log()
        assert.deepEqual([gap.record,gap.age,gap.run,gap.outcome,gap.legal], [2,age,0,0,0])
      }
      step()
      const second = log()
      assert.deepEqual([second.age,second.run,second.legal,second.combo], [11,2,1,2])
      step(0, 0, 3 + tick - 11)
      assert.equal(log().legal, tick < 14 ? 1 : 0)
      step(down | lk)
      assert.equal(log().record, tick < 14 ? 1 : 2)
      step(0, 0, 4)
      assert.equal(log().combo, tick < 14 ? 3 : 2)
    })
  }
}

const lines = JSON.stringify(report, null, 2)
  .replace(/\[\n\s+(-?\d+(?:,\n\s+-?\d+)+)\n\s+\]/g, (_,nums) => '['+nums.replace(/\s/g,'')+']')+'\n'
if (process.argv.includes('--refresh')) writeFileSync(path, lines)
else assert.deepEqual(report, JSON.parse(readFileSync(path,'utf8')))
console.log(report.trials.length+' mirrored route trials and full-state replays passed. '+
  'Heel confirms through tick 13. Matchstep links F27, guarded F28. Skip hit 2 chains at ticks 11–13 only.')
