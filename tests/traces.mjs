// Record the fixed combat and input trials. The authored cases are read-only.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'

const path = name => new URL(name, import.meta.url)
const read = name => readFileSync(path(name), 'utf8')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const source = read('traces/cases.json')
const {version, start, reference, cases, duration_ticks, input_probe, opposites_probe, priority_probes, range_probes} = JSON.parse(source)
const output = 'traces/observations.jsonl'
assert.equal(version, 2)
const buttons = [16, 2048, 4096, 32, 8192, 16384] // LP MP HP LK MK HK
const allSix = buttons.reduce((mask, bit) => mask | bit, 0)
const keyMask = 15 | allSix
const interrupt = 1024
const history = Array.from({length: 9}, (_, i) => 'history_' + i)
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--refresh'))

import {wasm, ptr, state, payload, bytes} from './packaged.mjs'
assert.ok(history.every(key => payload.fighter.includes(key)))
const moves = payload.roster.map(({id})=>Object.fromEntries(
  payload.records.filter(m=>m?.fighterId===id && m.mechanics?.code && m.phases[0].kind!=='action').map(m=>[m.mechanics.code,{
    id:m.id,startup:m.phases.find(p=>['release','active'].includes(p.kind)).from+1,
    phases:m.phases, outcomes:m.outcomes
  }])))
const ids = {build_sha256: sha(bytes), data_sha256: sha(JSON.stringify(payload.records)), cases_sha256: sha(source)}
const actor_fields = [
  'previous','pressed','released','input_dir','relative','tap','dir',
  'side','dash','dash_dir','pre_jump','jump_kind','air_attack','landing',
  'strength','proximity','throwable','throw_candidate','hittable','melee_candidate','shot_candidate','candidate','priority','result',
  'x','y','vx','vy','guard','crouch','pose','attack','age','contact','next_hit',
  'buffer','ttl','throw_dir','throw_ttl','charge','charge_gap','charge_finish','charge_edge',
  'stop','stopped','shot_ticks','shot_stop','shot_stopped','parry_stop','air_parry_stop',
  'parry_high','parry_low','parry_anti_air','parry_air','parry_route','parry_age','parry_clean','parry_red','parry_auto',
  'throw_phase','throw_age','tech','tech_allowed','protection','knockdown','floor_age','quick','wake',
  'stun','in_blockstun','hp','meter','combo','damage','shot','art','legal',
  'last_damage','last_posture','last_stun','stun_gauge','stun_clock','dizzy_pending','dizzy',
  'juggle','reel','air_reset', ...history
]
function actor(f, prior, mask) {
  const keys = mask & keyMask
  assert.equal(f.previous, keys)
  assert.equal(f.pressed, keys & ~prior.previous)
  assert.equal(f.released, prior.previous & ~keys)
  assert.equal(f.input_dir, prior.dir)
  assert.equal(f.history_0, keys | (prior.dir < 0 ? 32768 : 0))
  for (let i = 1; i < history.length; i++) assert.equal(f[history[i]], prior[history[i - 1]])
  const cancelContact = f.attack !== 0 && f.contact !== 0
  return [f.action_ticks, cancelContact, ...actor_fields.map(key => f[key] ?? 'unknown')]
}
function inputs(spans, duration = duration_ticks) {
  const pairs = Array.from({length: duration}, () => [0,0])
  let last = -1
  for (const [from, to, a, b] of spans) {
    assert.ok([from,to,a,b].every(Number.isInteger))
    assert.ok(last < from && from <= to && to < pairs.length)
    for (const mask of [a,b]) assert.equal(mask & (keyMask | interrupt), mask)
    pairs.fill([a,b], from, to + 1)
    last = to
  }
  return pairs
}

const ref = reference.close_jab
assert.equal(ref.pre_active + 1, ref.first_active_F)
assert.equal(ref.first_active_F + ref.active + ref.recovery, ref.next_action_F)
function reset() {
  wasm.bs_pair(ptr,start.p1_id,start.p2_id,start.mode,0)
  wasm.bs_arts(ptr,...start.super_selection)
  return state()
}
const initial = reset()
assert.equal(initial.sim_tick, 0)
assert.equal(initial.seed, start.seed)
assert.equal(initial.p.id, start.p1_id)
assert.equal(initial.cpu.id, start.p2_id)
assert.ok(initial.p.x < initial.cpu.x)
for (const key of history) {
  assert.equal(initial.p[key], 0)
  assert.equal(initial.cpu[key], 0)
}
const lines = [JSON.stringify({
  format: 'bloodsport.combat.v2', ...ids, start, initial,
  actor_fields: ['action_ticks', 'cancel_contact', ...actor_fields],
  moves: {jab: moves[start.p1_id][1], kick: moves[start.p1_id][2]},
  unknown: ['parry_window','collision_extents']
})]

function clean(mask) {
  if ((mask & 3) === 3) mask &= ~3
  if ((mask & 12) === 12) mask &= ~12
  return mask
}
function row(id, sim_tick, raw, g, prior) {
  const pair = raw.map(mask => wasm.bs_clean(mask))
  assert.deepEqual(pair, raw.map(clean))
  for (const k of ['p','cpu']) {
    assert.equal(g[k].action_ticks,prior[k].action_ticks + Number(!prior.freeze && !prior[k].stop))
  }
  const {frame, ticks, freeze, event} = g
  return JSON.stringify({
    id, sim_tick, pair, frame, ticks, freeze, event, resolution:g.resolution,
    events:Array.from({length:g.event_count},(_,i)=>g['event_'+i]),
    p1: actor(g.p, prior.p, pair[0]), p2: actor(g.cpu, prior.cpu, pair[1])
  })
}

const comparisons = {}
for (const trial of cases) {
  let prior = reset()
  assert.deepEqual(prior, initial)
  const contacts = []
  let clock = 0
  for (const [sim_tick, pair] of inputs(trial.inputs).entries()) {
    assert.equal(prior.sim_tick, sim_tick)
    wasm.bs_step2(ptr, ...pair)
    const g = state()
    assert.equal(g.sim_tick, sim_tick + 1)
    if (prior.freeze === 0) clock += Number(!prior.p.stop || !prior.cpu.stop)
    else assert.equal(g.freeze, prior.freeze - 1)
    assert.equal(g.frame, clock)
    assert.equal(g.ticks, initial.ticks - clock)
    const {event} = g
    if (event) {
      assert.ok([1,2,8].includes(event))
      assert.equal(g.p.contact, Number(event !== 8))
      assert.equal(g.p.age, moves[g.p.id][g.p.attack].startup)
      contacts.push({sim_tick, event})
    }
    if (sim_tick === 31) {
      assert.equal(g.p.age, 1)
      assert.equal(g.cpu.x - g.p.x, trial.id === 'jab-whiff' ? 220 : 194)
    }
    if (trial.id === 'jab-parry' && sim_tick === 32) {
      assert.equal(prior.cpu.previous, 0)
      assert.equal(prior.cpu.dir, -1)
      assert.equal(pair[1], 1)
      assert.equal(g.cpu.tap, 2)
    }
    if (trial.id === 'jab-parry' && sim_tick === 33) assert.equal(pair[1], 0)
    if (trial.id.endsWith('-crouch') && sim_tick === (trial.id === 'kick-crouch' ? 38 : 34)) {
      assert.equal(prior.cpu.crouch, 1)
      assert.equal(pair[1], 8)
    }
    lines.push(row(trial.id, sim_tick, pair, g, prior))
    prior = g
  }
  assert.ok(contacts.length <= 1)
  assert.equal(prior.p.attack, 0)
  assert.equal(prior.cpu.stun, 0)
  const observed = {
    outcome: contacts.length ? (contacts[0].event === 8 ? 'parry' : contacts[0].event === 2 ? 'guard' : 'hit') : 'whiff',
    first_contact_tick: contacts[0]?.sim_tick ?? null,
    damage: initial.cpu.hp - prior.cpu.hp
  }
  assert.deepEqual(observed, trial.baseline, trial.id)
  comparisons[trial.id] = trial.prediction === 'unknown' ? 'unknown'
    : trial.prediction === observed.outcome ? 'match' : 'mismatch'
  console.log(trial.id, comparisons[trial.id], 'prediction', trial.prediction, 'observed', observed)
}
assert.deepEqual(comparisons, {
  'jab-whiff': 'unknown', 'jab-hit': 'match', 'jab-guard': 'match',
  'jab-crouch': 'unknown', 'jab-parry': 'match', 'kick-crouch': 'unknown'
})

// Record both seats, then drive a fresh start using only the serialized pairs.
// No move assignment or damage is implied by a strength reaching input history.
function probe(id, pairs) {
  let prior = reset()
  assert.deepEqual(prior, initial)
  return pairs.map((pair, sim_tick) => {
    wasm.bs_step2(ptr, ...pair)
    const g = state()
    assert.equal(g.sim_tick, sim_tick + 1)
    assert.equal(g.frame, prior.frame + Number(!prior.freeze && (!prior.p.stop || !prior.cpu.stop)))
    const line = row(id, sim_tick, pair, g, prior)
    prior = g
    return {line, state: g}
  })
}
const pairs = inputs(input_probe.inputs, input_probe.duration_ticks)
for (const seat of [0,1]) {
  const masks = pairs.map(pair => pair[seat])
  for (const mask of [...buttons, allSix]) {
    assert.ok(masks.some((m, i) => m === mask && masks[i - 1] === 0 &&
      masks[i + 1] === mask && masks[i + 2] === 0), 'missing isolated press/hold/release ' + mask)
  }
  assert.ok(masks.some(m => (m & interrupt) && (m & allSix)))
  assert.ok(masks.some((m, i) => m === allSix && masks[i - 1] && masks[i - 1] !== allSix &&
    masks[i + 1] === allSix && masks[i + 2] && masks[i + 2] !== allSix), 'missing partial chord transition')
}
for (const trial of [input_probe, opposites_probe]) {
  const raw = inputs(trial.inputs, trial.duration_ticks)
  const expected = trial.canonical ? inputs(trial.canonical, trial.duration_ticks) : raw
  const recording = probe(trial.id, raw)
  const replay = recording.map(({line}) => JSON.parse(line).pair)
  assert.deepEqual(replay, expected)
  assert.deepEqual(probe(trial.id, replay), recording)
  lines.push(...recording.map(({line}) => line))
  console.log(trial.id, recording.length, 'ticks recorded and replayed on both sides')
}

// Both actors finish the walk-in at d194. Jin starts one tick before
// Rei. Both jabs then become active on tick 30, regardless of strength.
for (const {id, inputs: spans, ranks, resolution} of priority_probes) {
  const raw = inputs(spans,38)
  const recording = probe(id,raw)
  const g = recording[30].state
  assert.equal(g.resolution,resolution)
  assert.equal(g.p.candidate,1)
  assert.equal(g.cpu.candidate,1)
  assert.equal(g.p.priority,ranks[0])
  assert.equal(g.cpu.priority,ranks[1])
  assert.equal(g.p.result,Number(g.p.priority>=g.cpu.priority))
  assert.equal(g.cpu.result,Number(g.cpu.priority>=g.p.priority))
  assert.equal(g.cpu.hp,1000-45*g.p.result)
  assert.equal(g.p.hp,1000-52*g.cpu.result)
  assert.deepEqual(probe(id,recording.map(r=>JSON.parse(r.line).pair)),recording)
  lines.push(...recording.map(r=>r.line))
  console.log(id, 'tick 30', 'ranks', g.p.priority,g.cpu.priority, 'results', g.p.result,g.cpu.result)
}

for (const {id, inputs: spans, distance, result} of range_probes) {
  const recording = probe(id,inputs(spans,60))
  const g = recording[49].state
  assert.equal(g.cpu.x-g.p.x,distance)
  assert.equal(g.p.proximity,2)
  assert.equal(g.p.age,4)
  assert.equal(g.p.candidate,result)
  assert.equal(g.p.result,result)
  assert.equal(recording.at(-1).state.cpu.hp,1000-45*result)
  assert.deepEqual(probe(id,recording.map(r=>JSON.parse(r.line).pair)),recording)
  lines.push(...recording.map(r=>r.line))
  console.log(id,'tick 49',distance,'units, result',result)
}

const result = lines.join('\n') + '\n'
if (process.argv[2] === '--refresh') writeFileSync(path(output), result)
assert.ok(read(output) === result, 'Saved observations differ. Review the packaged build, cases and observations before --refresh.')
console.log(lines.length - 1, 'ticks verified', ids)
