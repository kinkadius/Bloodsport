// Local WebAssembly only. Browser comparisons use the same trace and reports.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readReplay,runReplay,firstDivergence} from '../tools/replay.mjs'
import {payload} from './packaged.mjs'

const trace=readReplay()
const clean=runReplay(trace)
const at=tick=>clean[tick].state
assert.equal(clean.length,121)
assert.equal(firstDivergence(trace,clean,runReplay(readReplay())),null)
assert.deepEqual(trace.versions,payload.versions)
assert.equal(at(0).seed,trace.setup.seed)
assert.deepEqual([at(0).p,at(0).cpu].map(f=>payload.roster[f.id].id),trace.setup.fighters)
assert.equal(at(0).cpu.x-at(0).p.x,trace.setup.distance)

// The jump actually crosses. Both histories keep the pre-movement facing.
assert.ok(at(28).p.x<at(28).cpu.x&&at(29).p.x>at(29).cpu.x)
for(const [key,dir] of [['p',1],['cpu',-1]]) {
  assert.equal(at(29)[key].input_dir,dir)
  assert.equal(at(29)[key].dir,-dir)
  assert.equal(at(30)[key].input_dir,-dir)
}

// After the crossover Jin's double quarter circle ends toward the left.
// Both fighters press all six during flash, then release and resynchronize.
assert.equal(at(54).event,5)
assert.equal(at(54).freeze,12)
for(let tick=54;tick<66;tick++) {
  assert.equal(at(tick+1).freeze,at(tick).freeze-1)
  assert.equal(at(tick+1).frame,at(54).frame)
  for(const key of ['p','cpu'])assert.equal(at(tick+1)[key].action_ticks,at(54)[key].action_ticks)
}
for(const key of ['p','cpu']) {
  assert.equal(at(56)[key].pressed&30768,30768)
  assert.equal(at(58)[key].previous,8)
  assert.equal(at(60)[key].previous,0)
}
assert.equal(at(67).frame,at(54).frame+1)
assert.equal(at(72).event,1)
assert.equal(at(120).p.hp,955)
assert.equal(at(120).cpu.hp,1000)

let comparisons=clean.length
for(const start of [28,29,54,56,65,72]) {
  const checkpoint=JSON.parse(JSON.stringify(clean[start]))
  const resumed=runReplay(trace,checkpoint)
  assert.equal(firstDivergence(trace,clean.slice(start),resumed),null)
  assert.deepEqual(checkpoint,clean[start])
  comparisons+=resumed.length
}

// Remove just one P2 sample. Jin now lands the super instead of being hit.
const changed=structuredClone(trace)
changed.pairs[55][1]=0
const variant=runReplay(changed)
assert.equal(variant.at(-1).state.cpu.hp,679)
assert.equal(variant.at(-1).state.p.hp,1000)
const report=firstDivergence(trace,clean,variant,changed)
assert.equal(report.tick,55)
assert.equal(report.checkpoint,56)
assert.equal(report.field,'cpu.previous')
assert.equal(report.expected,30776)
assert.equal(report.actual,0)
assert.deepEqual(report.versions,payload.versions)
assert.equal(report.seed,29)
assert.deepEqual(report.inputs,{tick:55,expected:[30776,30776],actual:[30776,0]})
assert.deepEqual(report.previous,trace.pairs.slice(46,55).map((masks,i)=>
  ({tick:46+i,expected:masks,actual:masks})))
for(const trial of Object.values(report.reproduction))assert.equal(trial.pairs.length,56)

// The report can travel alone. Replay it from stdin with no side files.
const path=name=>fileURLToPath(new URL(name,import.meta.url))
function cli(args,input,status) {
  const out=spawnSync(process.execPath,[path('../tools/replay.mjs'),...args],
    {input:JSON.stringify(input),encoding:'utf8'})
  assert.equal(out.status,status,out.stderr)
  return status===2?out.stderr:JSON.parse(out.stdout)
}
assert.deepEqual(cli([],null,0),{matched:true,versions:trace.versions,ticks:120,restoredAt:54})
assert.deepEqual(cli([path('traces/replay.json'),'-'],changed,1),report)
assert.deepEqual(cli(['--repro','-'],report,1),report)
// A mismatched restore cannot be reproduced with input prefixes alone.
const wrong=runReplay({...trace,setup:{...trace.setup,distance:330}})[54]
const suffix=firstDivergence(trace,clean.slice(54),runReplay(trace,wrong))
assert.equal(suffix.checkpoint,54)
assert.equal(suffix.field,'p.x')
assert.deepEqual(suffix.reproduction.restore,wrong)
assert.deepEqual(cli(['--repro','-'],suffix,1),suffix)
const later=firstDivergence(trace,clean.slice(54),runReplay(changed,clean[54]),changed)
assert.equal(later.checkpoint,56)
assert.deepEqual(cli(['--repro','-'],later,1),later)
assert.match(cli(['-'],{...trace,format:0},2),/format/)
assert.match(cli(['--repro','-'],{reproduction:{expected:trace}},2),/reproduction/)

const reseeded=structuredClone(trace)
reseeded.setup.seed=42
const initial=firstDivergence(trace,clean,runReplay(reseeded),reseeded)
assert.equal(initial.tick,null)
assert.equal(initial.checkpoint,0)
assert.equal(initial.field,'seed')
assert.equal(initial.actual,42)
assert.deepEqual(cli(['--repro','-'],initial,1),initial)
assert.throws(()=>runReplay(reseeded,clean[54]),/checkpoint/)
assert.throws(()=>firstDivergence(trace,clean,variant.slice(1)),/lengths/)
for(const key of ['build','rules','data']) {
  const bad=structuredClone(trace)
  bad.versions[key]+='-other'
  assert.throws(()=>runReplay(bad),new RegExp(key+' version'))
}
assert.throws(()=>runReplay({...trace,setup:{...trace.setup,fighters:['missing','rei']}}),/fighter/)
assert.throws(()=>runReplay({...trace,setup:{...trace.setup,arts:[0,99]}}),/art/)

// Resolve each seat independently, including a fighter with no authored arts.
const mixed={...trace,setup:{...trace.setup,fighters:['wick','jin'],arts:[0,1]},pairs:[[2,1]]}
const [{state:g}]=runReplay(mixed)
assert.deepEqual([g.p,g.cpu].map(f=>payload.roster[f.id].id),mixed.setup.fighters)
assert.deepEqual([g.p.art,g.cpu.art],mixed.setup.arts)

// CPU and Practice recordings can include SPECIAL, BURST or GUARD. Consume
// those signals verbatim without asking the offline planner for new intent.
const recorded={...trace,setup:{...trace.setup,mode:1,distance:0},pairs:[[0,64],[0,128],[0,256]]}
const offline=runReplay(recorded)
assert.deepEqual(offline.slice(1).map(({state:g})=>g.cpu.previous),[64,128,256])
for(const {state:g} of offline)assert.deepEqual([g.seed,g.plan,g.think],[29,0,0])

for(const masks of [[0],[1,2,3],[3,0],[0,12],[512,0],
  [0,32768],[2**32,0],[0,0.1],[-1,0],[null,0]]) {
  assert.throws(()=>runReplay({...trace,pairs:[[0,0],masks]}),/pair at tick 1/)
}
console.log(comparisons,'matching checkpoints, six fresh restores, crossover, freeze and CLI reproduction passed')
