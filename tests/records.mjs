import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {animationCues, decode, encode, frameReadout, simulation} from '../data/records.mjs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('../data/examples.json')
const book = decode(source)
assert.deepEqual(book, JSON.parse(source))
assert.deepEqual(decode(encode(book)), book)
assert.equal(book.moves.length, 3)
const [pin, skip, spark] = book.moves

// One decoded record supplies engine values, Practice text and cel spans.
const projected = simulation(pin)
const layout = read('../engine/moves.blood').split('pub struct Move {')[1].split('}')[0]
const keys = Array.from(layout.matchAll(/(\w+): i32/g), match => match[1])
assert.deepEqual(Object.keys(projected.bloodMove), keys)
assert.deepEqual(Object.values(projected.bloodMove), [5, 3, 8, 34, 176, 13, 8, 1, 0])
assert.equal(projected.preActive, 4)
assert.equal(frameReadout(pin), 'Pin · active F5–7 · recovery 8 · act F16')
assert.deepEqual(animationCues(pin), [
  {from: 0, to: 4, cel: 'sample.pin.coil', sound: null},
  {from: 4, to: 7, cel: 'sample.pin.extension', sound: 'snap'},
  {from: 7, to: 15, cel: 'sample.pin.retract', sound: null}
])
assert.equal(pin.outcomes.stun, 'unknown')
assert.equal(pin.resources.cost, 0)

const multi = simulation(skip)
assert.equal(multi.bloodMove, null)
assert.deepEqual(multi.runs.map(r => [r.from, r.to, r.hitIndex]), [[5, 7, 1], [10, 12, 2]])
assert.equal(frameReadout(skip), 'Skip · active F6–7, F11–12 · recovery 11 · act F24')
assert.equal(animationCues(skip)[2].cel, 'sample.skip.twist')
assert.equal(skip.cancels[0].hitIndex, 2)
const shot = simulation(spark)
assert.equal(shot.bloodMove, null)
assert.equal(shot.duration, 27)
assert.equal(shot.projectile.lifetime, 48)
assert.equal(frameReadout(spark), 'Spark · release F10, contact depends on travel · recovery 17 · act F28')
assert.equal(animationCues(spark)[1].from, shot.runs[0].from)
assert.deepEqual(skip.evidence.sourceRowIds, ['Sample-009'])
for (const {evidence, ...rest} of book.moves) {
  assert.doesNotMatch(JSON.stringify([rest, simulation(rest), frameReadout(rest), animationCues(rest)]), /Sample-009/)
}

let rejected = 0
function reject(edit, reason) {
  const draft = structuredClone(book)
  edit(...draft.moves, draft)
  assert.throws(() => encode(draft), reason)
  assert.throws(() => decode(JSON.stringify(draft)), reason)
  rejected++
}
reject((a,b,c,d) => d.schemaVersion++, /schemaVersion/)
reject((a,b,c,d) => d.fighters.push(d.fighters[0]), /duplicate id/)
reject((a,b) => b.id = a.id, /duplicate id/)
reject(a => a.fighterId = 'missing', /invalid fighter/)
reject(a => a.cancels[0].target = 'sample.missing', /missing cancel target/)
reject(a => a.cancels[0].hitIndex = 2, /cancel hit index/)
reject(a => a.cancels[0].to = 16, /cancel end/)
reject(a => a.cancels[0].from = 3, /cancel start/)
reject(a => a.cancels[0].outcome = 'other', /cancel outcome/)
reject(a => a.phases[0].from = -1, /phase start/)
reject(a => a.phases[0].from = null, /phase start/)
reject(a => a.phases[0] = null, /expected object/)
reject(a => a.phases[1].from++, /noncontiguous/)
reject(a => a.phases[1].from--, /noncontiguous/)
reject(a => a.phases[1].to = 4, /phase end/)
reject(a => a.phases[0].to = 1.5, /phase end/)
reject(a => a.phases[1].shape = 'missing', /missing attack shape/)
reject(a => a.shapes[0].width = 0, /width/)
reject(a => Object.assign(a.shapes[0], {y: -1, height: 2147483648}), /height/)
reject(a => Object.assign(a.shapes[0], {y: 1, height: 2147483647}), /height/)
reject((a,b) => b.phases[3].hitIndex = 1, /hit index/)
reject((a,b) => b.phases.splice(3,1), /gap between/)
reject((a,b,c) => c.projectile = null, /projectile and release/)
reject((a,b,c) => c.phases[1].to++, /single release/)
reject(a => a.cues[1].tick = 0, /cue tick/)
reject(a => a.cues[2].tick = 15, /cue tick/)
reject(a => a.resources.cost = 101, /cost/)
reject(a => a.proximity.max = 0, /proximity max/)
reject(a => a.outcomes.stun = null, /stun/)
reject(a => delete a.outcomes.stun, /missing stun/)
reject(a => a.name = 'Sample-009', /evidence only/)
reject(a => a.sourceRowIds = ['Sample-009'], /unexpected sourceRowIds/)
reject(a => a.travel = {from: 3, to: 3, distance: 1}, /travel end/)
reject(a => a.travel = {from: 0, to: 5, distance: -1}, /travel distance/)
reject(a => a.hurt = {from: 3, to: 16, x: 0, y: 0, width: 50, height: 20}, /hurt end/)
reject(a => a.hurt = {from: 3, to: 10, x: 0, y: 0, width: 0, height: 20}, /hurt width/)
const movement = JSON.parse(read('../characters/sluice/moves.json')).fighters[0].movement
reject((a,b,c,d) => {
  d.fighters[0].movement = structuredClone(movement)
  d.fighters[0].movement.dashBack.ticks = 0
}, /dash ticks/)
reject((a,b,c,d) => {
  d.fighters[0].movement = structuredClone(movement)
  d.fighters[0].movement.jump.airTicks = 1.5
}, /jump airTicks/)
assert.deepEqual(book, JSON.parse(source))
const jin = decode(read('../characters/jin/moves.json'))
assert.deepEqual(decode(encode(jin)), jin)
for (const [id,edit,pattern] of [
  ['super',m=>delete m.mechanics.stocks,/stocks/],
  ['super',m=>m.mechanics.stocks=4,/stocks/],
  ['super',m=>m.resources.cost=0,/Super Art/],
  ['super',m=>m.resources.cost=99,/capacity/],
  ['sun_wheel',m=>m.resources.cost=2147483647,/stocks/],
  ['sun_wheel',m=>m.input.command='236K',/super command/],
  ['sun_wheel',m=>m.mechanics.chipDamage=-1,/chipDamage/],
  ['sun_wheel',m=>m.mechanics.juggleCost=1.5,/juggleCost/],
  ['wave',m=>m.mechanics.stocks=2,/stocks/],
  ['wave',m=>m.mechanics.parryMeter=-1,/parryMeter/],
  ['ex_wave',m=>m.resources.cost=0,/EX cost/],
  ['ex_wave',m=>m.mechanics.ex=false,/EX command/],
  ['ex_wave',m=>m.input.command='236PK',/EX command/],
  ['ex_wave',m=>m.input.command='236KK',/base special/],
  ['ex_cyclone',m=>m.input.command='236PP',/duplicate EX/]
]) {
  const draft=structuredClone(jin)
  edit(draft.moves.find(m=>m.id==='jin.'+id))
  assert.throws(()=>encode(draft),pattern)
  assert.throws(()=>decode(JSON.stringify(draft)),pattern)
  rejected++
}
console.log('Records v1 — ' + (book.moves.length + jin.moves.length) + ' round-tripped, ' + rejected + ' invalid cases rejected on encode and decode')
for (const move of book.moves) console.log(frameReadout(move))
console.log('Pin i32 fields', Object.values(projected.bloodMove).join(' '), '· cels', animationCues(pin).map(c => c.cel).join(' → '))
