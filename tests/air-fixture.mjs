// Build only in a fresh directory. Leave all source packages and the
// ordinary roster, generated table and offline game untouched.
import {cpSync, readFileSync, writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {delimiter, join, resolve} from 'node:path'
import {encode} from '../data/records.mjs'

export const buttons = {LP:16, MP:2048, HP:4096, LK:32, MK:8192, HK:16384}

function normal(base, command) {
  const move = structuredClone(base)
  move.input.command = command
  move.cancels = []
  return move
}

function airNormal(base, button, i) {
  const move = normal(base, '8'+button)
  move.id = 'rill.air_'+button.toLowerCase()
  move.name = 'Jump '+button
  move.input.posture = 'airborne'
  const from = 1+i, to = from+2
  move.phases = [
    {kind:'startup', from:0, to:from},
    {kind:'active', from, to, hitIndex:1, shape:'tip'},
    // Leave one move running past touchdown.
    {kind:'recovery', from:to, to:button==='HK' ? 50 : to+3}
  ]
  move.shapes = [{id:'tip', x:45+i, y:12+i, width:100+i, height:40+i}]
  move.outcomes.guard = 'high'
  move.outcomes.damage = 20+i
  const cel = ['close_high_hand','vent_palm','lift_crossbar','heel_slide','heel_tucked','brace_heel'][i]
  move.cues = [{tick:0, cel:'jump'}, {tick:from, cel}, {tick:to, cel:'reset_palm'}]
  // Test both named cels and the numeric pose path through recovery.
  if (button==='HP') move.cues = [
    {tick:0, cel:'jump', pose:8}, {tick:from, cel, pose:9}, {tick:to, cel:'vent_palm', pose:10}
  ]
  if (button==='MP') move.mechanics = {version:1, buffer:8}
  return move
}

function personal(base) {
  const move = normal(base, 'HP+HK')
  move.id = move.fighterId+'.personal'
  move.name = 'Personal Action'
  return move
}

export function buildFixture(root) {
  const copy = (source, target=source) => cpSync(source, join(root,target), {recursive:true, errorOnExist:true, force:false})
  for (const path of ['engine','src','data','pack.mjs','build.sh','assets/rooftop.png','tests/packaged.mjs'])
    copy(path)
  for (const id of ['jin','rei','sluice','wick']) copy('characters/'+id)
  copy('characters/sluice','characters/rill')

  const file = join(root,'characters/rill/moves.json')
  const rill = JSON.parse(readFileSync(file,'utf8').replaceAll('sluice','rill'))
  rill.fighters[0].name = 'Rill'
  const palm = rill.moves.find(m=>m.input.command==='5LP')
  for (const button of ['HP','HK']) {
    const heavy = normal(palm,'5'+button)
    heavy.id = 'rill.ground_'+button.toLowerCase()
    heavy.name = 'Standing '+button
    rill.moves.push(heavy)
  }
  for (const [i,button] of Object.keys(buttons).entries()) rill.moves.push(airNormal(palm,button,i))
  const action = personal(palm)
  action.phases = [{kind:'action',from:0,to:12}]
  action.shapes = []
  action.outcomes = {guard:'none',parry:'none',knockdown:false,damage:0,stun:0,hitstun:0,
    blockstun:0,hitstop:0,push:0,hitAdvantage:0}
  action.resources = {cost:0,whiff:0,hit:0,guard:0,parry:0}
  action.cues = [{tick:0,cel:'cup_hands'},{tick:6,cel:'reset_palm'}]
  rill.moves.push(action)
  // The shared version must still lose to an explicit jumping LP.
  palm.mechanics = {version:1,airborne:true,airY:30}
  writeFileSync(file, encode(rill))
  writeFileSync(join(root,'characters/rill/manifest.json'), JSON.stringify({
    version:1, id:'rill', playable:true, artStatus:'candidate', spacing:150,
    drillAgainst:'wick', trial:'Jump + LP'
  }))

  const other = join(root,'characters/wick/moves.json')
  const wick = JSON.parse(readFileSync(other,'utf8'))
  wick.moves.push(personal(wick.moves.find(m=>m.input.command==='5LP')))
  writeFileSync(other, encode(wick))
  execFileSync('sh',['build.sh'],{cwd:root,stdio:'inherit',
    env:{...process.env, PATH:resolve('.tools')+delimiter+process.env.PATH}})
}
