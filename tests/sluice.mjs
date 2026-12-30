import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {animationCues, decode, encode, frameReadout, simulation} from '../data/records.mjs'

// Authored geometry and action clocks only. These checks do not step Blood.
const book = decode(readFileSync(new URL('../characters/sluice/moves.json', import.meta.url), 'utf8'))
assert.deepEqual(decode(encode(book)), book)
assert.deepEqual(book.fighters.map(f => f.id), ['sluice'])
const {movement} = book.fighters[0]
assert.ok(movement.walkForward > movement.walkBack)
assert.ok(movement.dashForward.distance > movement.dashBack.distance)
const byCommand = Object.fromEntries(book.moves.map(m => [m.input.command, m]))
assert.equal(book.moves.length, 5)
const {'5LP': palm, '2MK': heel, 'LP+LK': grip, '2HP': lift, '236LP': wave} = byCommand
for (const move of [palm, heel, grip, lift, wave]) {
  assert.equal(move.resources.cost, 0)
  const {runs, duration} = simulation(move)
  const cues = animationCues(move)
  assert.ok(cues.some(c => c.from === runs[0].from && c.sound))
  assert.equal(cues.at(-1).to, duration)
  const example={...move,evidence:{...move.evidence,sourceRowIds:['Sample-014']}}
  assert.doesNotMatch(JSON.stringify([simulation(example), frameReadout(example), animationCues(example)]), /Sample-014/)
  const {hitAdvantage, hitstun} = move.outcomes
  if (hitAdvantage !== 'unknown') assert.equal(hitAdvantage, hitstun - (duration - runs[0].from - 1))
}
assert.equal(frameReadout(heel), 'Heel Brake · active F7–11 · recovery 18 · act F30')
assert.deepEqual([heel.outcomes.guard, heel.outcomes.parry], ['low', 'low'])
assert.deepEqual([grip.outcomes.guard, grip.outcomes.parry, grip.outcomes.knockdown], ['none', 'none', true])
assert.equal(simulation(grip).duration, 24)
const low = simulation(heel)
assert.equal(heel.outcomes.blockstun - (low.duration - low.runs[0].from - 1), -5)
assert.deepEqual([low.hurt.from, low.hurt.to], [low.runs[0].to, 22])
assert.deepEqual(animationCues(heel).find(c => c.cel.endsWith('.shin_exposed')), {
  from: 11, to: 22, cel: 'sluice.heel_brake.shin_exposed', sound: null
})

// World rectangles are half-open. The victim extends 40 units either side of its origin.
function touches(box, facing, distance, height, altitude = 0, travel = 0) {
  const x = facing * (box.x + travel)
  const far = x + facing * box.width
  const target = facing * distance
  return Math.min(x, far) < target + 40 && Math.max(x, far) > target - 40 &&
    box.y < altitude + height && box.y + box.height > altitude
}

const shot = simulation(wave)
function waveFrame(facing, distance, height) {
  const [crest] = shot.runs
  for (let age = 0; age < shot.projectile.lifetime; age++) {
    if (touches(crest, facing, distance, height, 0, age * shot.projectile.speed)) {
      return crest.from + 1 + age
    }
  }
  return null
}

// Contact at elapsed tick 6 permits the wave to start at tick 7.
// A normal special can be guarded on the final hitstun update (guide 13).
assert.deepEqual(heel.cancels, [
  {kind: 'special', target: wave.id, outcome: 'hit', hitIndex: 1, from: 7, to: 14}
])
const [cancel] = heel.cancels
const [kick] = low.runs
const guardAt = heel.outcomes.hitstun
for (const facing of [-1, 1]) {
  const [forearm] = simulation(lift).runs
  assert.equal(touches(forearm, facing, 150, 145), false)
  assert.equal(touches(forearm, facing, 150, 240), true)
  assert.equal(touches(forearm, facing, 150, 145, 200), true)
  assert.equal(touches(forearm, facing, 72, 145, 200), false)
  assert.equal(touches(forearm, facing, 73, 145, 200), true)
  for (const height of [240, 145]) {
    for (const [move, tip] of [[palm, 200], [heel, 280], [grip, 161]]) {
      const [box] = simulation(move).runs
      for (const d of [129, 150, tip]) assert.ok(touches(box, facing, d, height))
      assert.equal(touches(box, facing, tip + 1, height), false)
    }
    for (const d of [150, 280]) assert.equal(touches(kick, facing, d, height, 47), false)
    assert.equal(waveFrame(facing, 155, height), 10)
    assert.equal(waveFrame(facing, 156, height), 11)
    const afterHit = d => waveFrame(facing, d + heel.outcomes.push, height)
    assert.equal(afterHit(150), 12)
    assert.equal(afterHit(215), guardAt - 1)
    assert.equal(afterHit(216), guardAt)
    assert.equal(afterHit(280), 25)
    assert.ok(afterHit(280) > shot.duration)
    // Every allowed cancel after each possible first contact converts close and fails at the tip.
    for (let hit = kick.from; hit < kick.to; hit++) {
      const start = Math.max(hit + 1, cancel.from)
      assert.ok(start < cancel.to)
      for (let tick = start; tick < cancel.to; tick++) {
        const delay = tick - (hit + 1)
        assert.ok(afterHit(150) + delay < guardAt)
        assert.ok(afterHit(280) + delay > guardAt)
      }
    }
  }
}
console.log('Sluice v1 · both facings and postures · Heel Brake → Spillway converts at 150, guardable at 280 · earliest cancel boundary 215/216')
