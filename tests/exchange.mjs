// Match the two starter books against each other with Blood's box predicate.
// This projects authored action ticks. See matchup.mjs for live paired trials.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {decode, encode, simulation} from '../data/records.mjs'

const read = file => readFileSync(new URL('../'+file, import.meta.url), 'utf8')
const books = ['sluice','wick'].map(key => decode(read('characters/'+key+'/moves.json')))
const book = decode(encode({
  schemaVersion: 1, fighters: books.flatMap(b=>b.fighters), moves: books.flatMap(b=>b.moves)
}))
const payload = JSON.parse(read('Bloodsport.html').match(/const payload = (.*);\n/)[1])
const {instance} = await WebAssembly.instantiate(Buffer.from(payload.wasm,'base64'))
const {bs_overlap} = instance.exports
const moves = Object.fromEntries(book.moves.map(m=>[m.id,m]))
const heel = moves['sluice.heel_brake'], palm = moves['sluice.stop_palm']
const elbow = moves['wick.matchstep'], jab = moves['wick.jab']
const back = book.fighters.find(f=>f.id==='wick').movement.walkBack
const [heelRun] = simulation(heel).runs
const tip = heelRun.x + heelRun.width + 39
assert.equal(tip,280)
assert.equal(tip - (simulation(moves['wick.ankle_tap']).bloodMove.reach+39),72)

function box(shape, origin, facing) {
  const x = facing > 0 ? origin+shape.x : origin-shape.x-shape.width
  return [x,shape.y,shape.width,shape.height]
}
const body = height=>({x:-40,y:0,width:80,height})
const meets = (a,b)=>Boolean(bs_overlap(...a,...b))
function travel(span,tick) {
  if (!span) return 0
  const elapsed = Math.max(0, Math.min(span.to,tick+1)-span.from)
  return Math.floor(elapsed*span.distance/(span.to-span.from))
}
function attack(move,t) {
  const {runs, projectile} = simulation(move)
  const run = runs.find(r=>t>=r.from && t<(projectile?r.from+projectile.lifetime:r.to))
  if (!run || !projectile) return run
  return {...run,x:run.x+(t-run.from)*projectile.speed}
}
function touches(move, distance, tick, side, height) {
  const strike = attack(move,tick)
  return strike && meets(box(strike,0,side),box(body(height),side*distance,-side))
}
function conversion(move,d,side,h) {
  const {preActive} = simulation(move)
  assert.ok(touches(move,d,preActive,side,h))
  const [route] = move.cancels
  assert.equal(route.outcome,'hit')
  const target = moves[route.target]
  const {runs:[r], projectile} = simulation(target)
  const end = projectile ? r.from+projectile.lifetime : r.to
  for(let t=r.from;t<end;t++) {
    if(touches(target,d+move.outcomes.push,t,side,h)) {
      const delta = route.from-preActive+t
      return [delta,delta<move.outcomes.hitstun]
    }
  }
  return null
}
for(const side of [-1,1]) for(const height of [145,240]) {
  const start = tip+back
  assert.equal(start,290)
  for(let tick=heelRun.from;tick<heelRun.to;tick++) {
    assert.ok(touches(heel,tip,tick,side,height))
    assert.ok(!touches(heel,start,tick,side,height))
  }
  // A rush aimed at a recovering limb sees a different target than a rush
  // thrown at idle. Move Wick each tick, then intersect the two shapes.
  function exchange(startFrame,checkPalm) {
    for(let t=0;t<simulation(elbow).duration;t++) {
      const d = Math.max(129,start-travel(elbow.travel,t))
      const frame = startFrame+t
      if(checkPalm && touches(palm,d,t-5,side,height))return ['palm',t+1,d]
      const hit = attack(elbow,t)
      if(!hit)continue
      const strike = box(hit,side*d,-side)
      if(meets(strike,box(body(height),0,side)))return ['body',frame,d]
      const shin = heel.hurt
      if(!checkPalm && frame-1>=shin.from && frame-1<shin.to &&
        meets(strike,box(shin,0,side)))return ['shin',frame,d]
    }
    return null
  }
  assert.deepEqual(exchange(12,false),['shin',21,188])
  assert.deepEqual(exchange(13,false),['shin',22,188])
  assert.equal(exchange(14,false),null)
  assert.deepEqual(exchange(12,true),['palm',9,188])

  assert.deepEqual(conversion(heel,150,side,height),[12,true])
  assert.deepEqual(conversion(heel,280,side,height),[25,false])
  assert.deepEqual(conversion(jab,150,side,height),[5,true])
  assert.deepEqual(conversion(jab,176,side,height),[5,true])
  const rush = simulation(elbow), p = simulation(palm)
  const remaining = rush.duration - rush.preActive - 1
  assert.equal(remaining-elbow.outcomes.blockstun,8)
  assert.ok(p.preActive+1<=8)
  for(const d of [240,266,267,271]) {
    const beforePush = d-travel(elbow.travel,rush.preActive)
    assert.ok(touches(elbow,beforePush,rush.preActive,side,height))
    const final = beforePush+elbow.outcomes.push
    assert.ok(touches(palm,final,p.preActive,side,height))
    assert.equal(touches(jab,final,simulation(jab).preActive,-side,height),d<=266)
  }
}
console.log('Both facings × both postures · last shin contact F22, withdrawn F23 · palm interrupts F9 · both confirm routes verified')
