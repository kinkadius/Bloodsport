// Authoring checks against stationary rectangles. These predictions exclude engine
// input buffers, throw protection, wakeup, and posture damage scaling.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {animationCues, decode, encode, simulation} from '../data/records.mjs'

const book = decode(readFileSync(new URL('../characters/wick/moves.json', import.meta.url), 'utf8'))
assert.deepEqual(decode(encode(book)), book)
assert.deepEqual(book.fighters.map(f => f.id), ['wick'])
const moves = Object.fromEntries(book.moves.map(m => [m.id.slice('wick.'.length), m]))
const {matchstep, jab, rising_knee: knee, ankle_tap: low, spark} = moves

// Command, first active or release F, total, last touching distance, guard, parry, KD.
const expected = {
  matchstep:   ['236MK', 10, 25, 271, 'either', 'high', false],
  jab:         ['5LP',    3, 13, 176, 'either', 'either', false],
  ankle_tap:   ['2LK',    5, 15, 208, 'low',    'low',  false],
  rising_knee: ['623LK',  5, 35, 186, 'either', 'high', true],
  throw:       ['LP+LK',  3, 24, 155, 'none',   'none', true],
  spark:       ['236LP', 13, 20, 344, 'either', 'either', false],
  heel_drop:   ['MP+MK', 16, 31, 194, 'high',   'high', false]
}
assert.deepEqual(Object.keys(moves).sort(), Object.keys(expected).sort())

// All travel ends before first active. A projectile tests overlap at age zero
// on release, then once per tick until the exclusive lifetime boundary.
function contactFrame(move, distance, facing, height, feet = 0) {
  const {runs: [r], projectile, travel} = simulation(move)
  const separation = Math.max(129, distance - (travel?.distance ?? 0))
  const victim = facing * separation
  if (feet >= r.y + r.height || feet + height <= r.y) return null
  for (let age = 0; age < (projectile?.lifetime ?? 1); age++) {
    const near = r.x + age * (projectile?.speed ?? 0)
    const left = facing === 1 ? near : -near - r.width
    if (left < victim + 40 && left + r.width > victim - 40) return r.from + 1 + age
  }
  return null
}
const touches = (...args) => contactFrame(...args) !== null

for (const [id, [command, first, total, tip, guard, parry, kd]] of Object.entries(expected)) {
  const move = moves[id]
  const {preActive, duration, runs, travel} = simulation(move)
  const o = move.outcomes
  assert.deepEqual([move.input.command, preActive + 1, duration], [command, first, total], id)
  assert.equal(move.input.posture, move === low ? 'crouching' : 'standing')
  assert.ok(move.input.states.includes('neutral'))
  assert.equal(move.resources.cost, 0)
  assert.deepEqual([o.guard, o.parry, o.knockdown], [guard, parry, kd], id)
  assert.ok(o.damage > 0 && o.stun > 0 && o.hitstop > 0 && o.hitstun > 0 && o.push > 0)
  if (!kd && !move.projectile) assert.equal(o.hitAdvantage, o.hitstun - (total - first))
  if (travel) assert.ok(travel.to <= preActive)
  if (move !== jab) assert.deepEqual(move.cancels, [])
  const cues = animationCues(move)
  const example={...move,evidence:{...move.evidence,sourceRowIds:['Sample-038']}}
  assert.doesNotMatch(JSON.stringify([simulation(example),animationCues(example)]), /Sample-038/)
  assert.equal(runs.length, 1)
  assert.ok(cues.some(c => c.from === preActive && c.sound), id + ' active pose and sound')
  assert.ok(cues.some(c => c.from === runs[0].to), id + ' recovery pose')
  assert.equal(cues.at(-1).to, total)
  for (const side of [-1, 1]) {
    for (const height of [145, 240]) {
      for (const distance of [129, 150, tip, tip + 1]) {
        assert.equal(touches(move, distance, side, height), distance <= tip,
          [id, side, height, distance].join(' '))
      }
    }
  }
}

// Matchstep must recover before starting the jab. First-hit +5 allows
// the F3 jab to connect even allowing one tick of early guard.
assert.deepEqual(matchstep.travel, {from: 1, to: 8, distance: 102})
assert.equal(book.fighters[0].movement.walkBack, 10)
const remaining = move => simulation(move).duration - simulation(move).preActive - 1
assert.equal(matchstep.outcomes.blockstun - remaining(matchstep), -8)
assert.ok(simulation(jab).bloodMove.startup < matchstep.outcomes.hitAdvantage)
const afterRush = d => Math.max(129, d - matchstep.travel.distance) + matchstep.outcomes.push
for (const side of [-1, 1]) {
  for (const height of [145, 240]) {
    for (const d of [240, 266, 267, 271]) {
      assert.equal(touches(jab, afterRush(d), side, height), d <= 266)
    }
    for (const d of [129, 150, 176]) {
      assert.ok(touches(knee, d + jab.outcomes.push, side, height))
    }
    assert.equal(contactFrame(spark, 146, side, height), 13)
    assert.equal(contactFrame(spark, 147, side, height), 14)
    assert.equal(contactFrame(spark, 280, side, height), 26)
    assert.equal(contactFrame(spark, 344, side, height), 31)
  }
  assert.ok(touches(knee, 150, side, 90, 250))
  assert.ok(!touches(knee, 190, side, 90, 250))
  assert.ok(!touches(knee, 150, side, 90, 340))
}

// Only a confirmed hit opens the cancel. Even the last valid request
// leaves time for the knee. Waiting for jab recovery loses the combo.
assert.deepEqual(jab.cancels, [
  {kind: 'special', target: knee.id, outcome: 'hit', hitIndex: 1, from: 3, to: 9}
])
const [route] = jab.cancels
const [punch] = simulation(jab).runs
for (let hit = punch.from; hit < punch.to; hit++) {
  const start = Math.max(hit + 1, route.from)
  assert.ok(start < route.to)
  for (let cancel = start; cancel < route.to; cancel++) {
    // A special may be guarded on the last hitstun tick (guide 13).
    assert.ok(cancel + simulation(knee).preActive < hit + jab.outcomes.hitstun)
  }
}
assert.ok(simulation(knee).bloodMove.startup > jab.outcomes.hitAdvantage)
assert.equal(knee.outcomes.blockstun - remaining(knee), -19)
assert.equal(low.outcomes.blockstun - remaining(low), -2)
assert.deepEqual(spark.projectile, {speed: 11, lifetime: 19})
assert.ok(simulation(spark).duration < simulation(spark).preActive + spark.projectile.lifetime)
console.log('Wick v1 — 7 moves, mirrored standing/crouching bounds, rush link through 266, hit-only jab → knee')
