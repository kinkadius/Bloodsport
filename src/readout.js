const recordIndex=new Map(payload.records.flatMap((m,i)=>m?[[m.id,i]]:[]))
// Practice projects the same post-step state as a replay. Query a copy
// so inspecting either fighter never writes into the live Match.
const practiceProbe=wasm.blood_alloc(4*payload.probe.length,16)
const practiceFighter=wasm.blood_alloc(4*payload.fighter.length,16)
function probeFighter(f) {
  word(practiceFighter,payload.fighter.length).set(payload.fighter.map(key=>f[key]))
  wasm.bs_probe(practiceProbe,practiceFighter)
  const view=word(practiceProbe,payload.probe.length)
  return Object.fromEntries(payload.probe.map((key,i)=>[key,view[i]]))
}

// The move list and live inspector use the same inclusive frame labels.
function frameIntervals(phases) {
  const prefix={startup:'S',active:'A',gap:'G',release:'P',recovery:'R',action:'N'}
  return phases.map(p=>prefix[p.kind]+(p.from+1)+(p.to===p.from+1?'':'–'+p.to)).join(' ')
}

function practiceView(f) {
  const probe=probeFighter(f), boxes=[]
  const x=f.pre_height?f.pre_x:f.x,y=f.pre_height?f.pre_y:f.y
  const local=(kind,b)=>boxes.push({kind,x:x+(f.dir===1?b.x:-b.x-b.width),
    y:y+b.y,w:b.width,h:b.height})
  const height=f.pre_height || (f.crouch&&!f.wake?145:240)
  boxes.push({kind:'hurt',x:x-40,y,w:80,h:height})
  const record=payload.records[f.record]
  const hurt=payload.records[f.pre_record]?.hurt, tick=f.pre_age-1
  if(hurt && tick>=hurt.from && tick<hurt.to)local('hurt',hurt)
  if(probe.width)local(f.throw_phase?'throw':'hit',probe)
  if(probe.shot_width)boxes.push({kind:'shot',x:f.sx-Math.floor(probe.shot_width/2),
    y:probe.shot_y,w:probe.shot_width,h:probe.shot_height})
  const targets=[]
  for(const {target} of record?.cancels || []) {
    const id=recordIndex.get(target)
    if(wasm.bs_cancel(practiceFighter,id))targets.push(payload.records[id].name)
  }
  let name='Neutral',phase='IDLE',intervals='',firstFree=0
  let phases,age=f.age
  if(record) {
    name=record.name
    phases=record.phases
  } else if(f.throw_phase) {
    const grip=payload.records.find(m=>m && m.fighterId===payload.kitIds[f.book] && m.input.command==='LP+LK')
    name=['',grip?.name||'Throw','Grab','Caught','Release','Tech'][f.throw_phase]
    age=f.throw_age
    if(f.throw_phase===1)phases=grip?.phases || [
      {kind:'startup',from:0,to:2},{kind:'active',from:2,to:3},{kind:'recovery',from:3,to:24}]
    else phase=name.toUpperCase()
  } else {
    const state=f.dizzy?'Dizzy':f.air_reset?'Air reset':f.knockdown===2?'Down':f.knockdown?'Falling':f.parry_stop?'Parry':
      f.stun?(f.in_blockstun?'Blockstun':'Hitstun'):f.dash?'Dash':f.pre_jump?'Takeoff':
      f.y?'Air':f.landing?'Landing':f.guard?'Guard':f.crouch?'Crouch':''
    if(state){name=state;phase=state.toUpperCase()}
  }
  if(phases) {
    intervals=frameIntervals(phases)
    firstFree=phases.at(-1).to+1
    phase=phases.find(p=>age>p.from && age<=p.to)?.kind.toUpperCase() || 'IDLE'
  }
  return {name,phase,intervals,firstFree,legal:[...new Set(targets)].join(', ')||'—',boxes}
}
