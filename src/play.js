// Browser adapter. The Blood module owns all frame state, commands,
// durations, contacts, animation selection, CPU choices and scoring.
const count=payload.match.reduce((n,[,kind])=>n+(kind==='i32'?1:payload.fighter.length),0)
const ptr=wasm.blood_alloc(count*4,16)
const word=(base,n)=>new Int32Array(wasm.memory.buffer,base,n)
const snapshots=matchSnapshots(payload,wasm,ptr)
const state=snapshots.read
let localVersus=false
let match, t=0, mode=0, overlay='', savedOverlay='', stepping=false
let audio, audible=true, sample
function unlock() {
  if(!audible || !window.AudioContext) return
  if(!audio) {
    audio=new AudioContext()
    sample=audio.createBuffer(1,audio.sampleRate*.48,audio.sampleRate)
    const data=sample.getChannelData(0)
    for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
  }
  if(audio.state==='suspended')audio.resume()
}
// A short filtered-noise impact and a descending oscillator. No soundtrack.
function sound(which) {
  if(!audio || !audible || !which) return
  // Short, bright parry and low grip distinguish them from guard and strike.
  const parry=which===8 || which===9, grip=which===10
  if(which>=8)which=[8,9,10,2,3,6][which-8]
  const now=audio.currentTime
  const duration=[0,.12,.09,.2,.14,.45,.22,.3,.16,.23,.075][which]
  for(let i=0;i<2;i++) {
    const src=i?audio.createOscillator():audio.createBufferSource()
    const volume=audio.createGain(), filter=audio.createBiquadFilter()
    if(i) {
      src.frequency.value=[0,149,354,119,172,540,225,88,950,1330,84][which]
      src.frequency.exponentialRampToValueAtTime(parry?620:38,now+duration)
    } else src.buffer=sample
    filter.type='lowpass'
    filter.frequency.value=parry?6900:grip?660:which===2?4900:1650
    filter.frequency.exponentialRampToValueAtTime(140,now+duration)
    volume.gain.value=which===6?.06:.17
    volume.gain.exponentialRampToValueAtTime(.0001,now+duration)
    src.connect(filter).connect(volume).connect(audio.destination)
    src.start();src.stop(now+duration)
  }
}
const responses=['PARRY','RED PARRY','CATCH','TECH','THROW','QUICK STAND']
let effectsOn=true,roundDecision=null,committedResult=null
let response='',responseUntil=0,timeline,offlineThrough=-1
function begin(next=1,local=false) {
  roundDecision=committedResult=null
  responseUntil=0
  timeline=eventTimeline()
  offlineThrough=-1
  localVersus=local
  const restarting=mode>=2 && next>=2
  const openLab=!restarting || !lab.hidden
  if(!restarting){book=0;selectedPair=null}
  mode=next
  stepping=restarting && stepping
  if(restarting)refreshPad(0)
  interruptAll()
  for(const s of slots)s.interrupted=false
  if(book)recorder.reset(restarting,-1,-1,112)
  else recorder.reset(restarting,...seats,mode>=2?payload.roster[seats[0]].spacing:0)
  match=state()
  t=0
  closePanel()
  configurePractice(openLab)
  $('versus').hidden=mode!==0
  $('drill').hidden=mode!==0
  $('pause').hidden=mode===0
  $('start').hidden=mode!==0
  $('game').setAttribute('aria-label',book?'Sample gap practice':
    names[match.p.id]+' versus '+names[match.cpu.id]+(mode===0?'. Press Start to fight.':mode>1?'. Practice.':localVersus?'. Local versus.':'. Arcade match.'))
  $('fighters').hidden=mode===1
  draw()
}
function swap() {
  if(mode===1 || overlay || book)return
  selectedPair=null
  seats.reverse()
  arts.reverse()
  begin(mode)
}
function closePanel() {
  overlay=''
  lab.inert=false
  $('overlay').hidden=true
  $('overlay').replaceChildren()
}
function panel(id,title,body,options) {
  overlay=id
  lab.inert=id==='moves'||id==='fighters'
  if(mode>=2)discardUnplayed()
  for(const s of slots)s.taps=0
  const parent=$('overlay')
  parent.innerHTML='<div role="dialog" aria-modal="true" aria-label="'+title+'" class="panel"><h1>'+title+'</h1>'+body+'<div class="choices"></div></div>'
  parent.hidden=false
  for(const [label,fn] of options) {
    const el=document.createElement('button')
    el.textContent=label
    el.onclick=fn
    parent.querySelector('.choices').append(el)
  }
}
function pause() {
  if(!mode || match.phase===3)return
  if(overlay==='pause'){if(mode>=2)resumePractice();else closePanel();return}
  if(overlay)return
  const options=[['Resume',mode>=2?resumePractice:closePanel],['Move list',guide],['Restart',()=>begin(mode,localVersus)],['Title',()=>begin(0)]]
  if(mode>=2)options.splice(1,0,['Step · .',stepPractice],[mode===2?'Dummy guard on':'Dummy guard off',changeDummy])
  panel('pause',mode>=2?'Practice':'Paused','',options)
  if(mode>=2)$('overlay').firstElementChild.classList.add('practiceMenu')
}
function backFromGuide() {
  closePanel()
  if(savedOverlay==='pause') pause()
  if(savedOverlay==='end') results()
}
function guide() {
  if(overlay==='moves'){backFromGuide();return}
  if(overlay && overlay!=='pause' && overlay!=='end')return
  savedOverlay=overlay
  function show(second) {
    const f=second?match.cpu:match.p
    const options=[['Back · M',backFromGuide]]
    if(!book)options.push([second?'P1 moves':'P2 moves',()=>show(!second)])
    if(mode===0 || savedOverlay==='end')options.push(['Practice',()=>begin(2)])
    else if(mode>=2)options.push([mode===2?'Dummy guard on':'Dummy guard off',changeDummy])
    panel('moves',(book?'Sample':escapeText(names[f.id]))+' / Frame data',kitGuide(f),options)
  }
  show(false)
}
function results() {
  const {winner,p,cpu}=committedResult
  panel('end',localVersus?'P'+winner+' wins':winner===1?'Victory':'Defeat','<p>'+escapeText(names[p.id])+' &nbsp; '+p.wins+' – '+cpu.wins+' &nbsp; '+escapeText(names[cpu.id])+'</p>',
    [['Rematch',()=>begin(1,localVersus)],['Practice',()=>begin(2)],['Title',()=>begin(0)]])
}
$('versus').onclick=()=>begin(1,true)
$('swap').onclick=swap
$('drill').onclick=()=>begin(2)
$('moves').onclick=guide
$('pause').onclick=pause
$('start').onclick=()=>{unlock();begin()}
$('effects').onclick=()=>{
  effectsOn=!effectsOn
  $('effects').setAttribute('aria-pressed',String(effectsOn))
  draw()
}
$('sound').onclick=()=>{
  audible=!audible
  $('sound').setAttribute('aria-pressed',String(audible))
  if(audible){unlock();sound(2)}
}
$('full').onclick=async()=>{
  try {
    if(document.fullscreenElement)await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }catch{ $('full').title='Full screen unavailable in this browser' }
}
window.addEventListener('pointerdown',unlock)
function banner(message,scale,y=275) {
  const w=message.length*6.8*scale/2+44
  poly(black,640-w+34,y-18,640+w,y-18,640+w-34,y+7*scale+18,640-w,y+7*scale+18)
  type(message,640,y,scale,{align:.5,weight:.85,slant:.24})
}
function present(through) {
  publishEvents(timeline.confirm(through))
}
// A delayed-input driver returns only newly confirmed events. Publish them
// at the presentation boundary, after all silent replay steps have finished.
function publishEvents(events) {
  for(const {kind,tick,result} of events) {
    if(kind===7)roundDecision=result
    if(kind===14) {
      committedResult=result
      results()
      continue
    }
    if(kind>=8 && kind<=13) {
      response=responses[kind-8]
      responseUntil=tick+1+28
    }
    sound(kind===15?2:kind)
  }
}
function draw() {
  // Offline inputs are final. Only this handoff commits queued effects.
  const g=match
  present(offlineThrough)
  const decided=roundDecision?.tick===g.finish_tick && g.phase>1
  // Keep score markers at the last confirmed decision during prediction.
  const players=[{...g.p,wins:roundDecision?.p.wins??0},
    {...g.cpu,wins:roundDecision?.cpu.wins??0}]
  const views=mode>=2?[practiceView(g.p,g.cpu),practiceView(g.cpu,g.p)]:null
  if(!mode) {
    for(const f of players) f.pose=(Math.floor(t/36)+f.id)%4===3?1:0
  }else if(decided){
    for(const f of players) {
      if(f.hp===0){
        f.pose=11
        f.down=g.finish<98
        if(f.down) f.y=0
      }else {f.pose=0;f.y=0}
      f.shot=0
      f.attack=0
    }
  }
  ctx.save()
  const cues=effectsOn?timeline.visuals(g.sim_tick-1):[]
  // A camera offset is a sample, never an impulse added to the last frame.
  // Use just the newest strike during a trade. HUD and bars stay anchored.
  const hit=cues.findLast(c=>[1,3,4,12].includes(c.kind) && c.age<4)
  if(hit) {
    box(0,0,W,H,black)
    ctx.translate(hit.face*[4,-2,1,-1][hit.age],[1,-2,1,0][hit.age])
  }
  stage(t,players,cues)
  if(views && !lab.hidden && boxesVisible())collisionOverlay(views)
  ctx.restore()
  hud(players,wasm.bs_count(g.ticks),g.round,mode>=2,localVersus)
  for(const [i,f] of players.entries()) {
    if(f.display>0 && f.combo>1) {
      const x=i?1226:54
      const width=210
      box(i?x-width:x,137,width,75,black)
      type(f.combo+' HITS',i?x-15:x+15,148,4.2,{align:i,weight:.6,slant:.2})
      type(f.damage+' DMG',i?x-15:x+15,187,2,{align:i,weight:.48})
    }
  }
  if(mode && g.phase===1 && t<responseUntil)
    type(response,640,149,3.6,{align:.5,weight:.55,slant:.14})
  if(!mode)promptPlay(t,profile(0)[10].includes('Enter')?'ENTER OR START':'PRESS START')
  else if(decided && g.phase===2) banner(['','K.O.','TIME UP','DOUBLE K.O.','DRAW'][roundDecision.rule],14)
  else if(mode>1) {
    const f=g.p,v=views[0]
    if(!lab.hidden)practiceReadout(g,views)
    box(367,635,546,72,black)
    const line=f.attack?v.name.toUpperCase()+'  '+v.phase+'  '+f.age+'F':recorder.label()
    type(line,640,646,Math.min(2.35,77/line.length),{align:.5,weight:.5})
    type(stepping?'. STEP   START RESUME   R RESET':book?'SAMPLE GAP   M MOVE LIST':'R RESET   G DUMMY GUARD   . FRAME STEP',640,681,1.9,{align:.5,weight:.28})
  }else if(g.phase===1 && g.frame<32) banner('FIGHT!',10,221)
}
function tick() {
  if(overlay||bindings.open)return
  if(!mode){t++;return}
  if(match.phase===3)return
  const p1=samplePlayer(0)
  if(localVersus)match=advancePair(p1,samplePlayer(1))
  else {
    if(mode>=2)recorder.step(p1)
    else wasm.bs_step(ptr,p1)
    match=state()
  }
  timeline.record(match)
  offlineThrough=match.sim_tick-1
  t=match.sim_tick
}
const frameTime=1000/60
let last=0,acc=0
function loop(now) {
  acc+=Math.min(100,now-last)
  last=now
  if(acc>=frameTime) {
    while(acc>=frameTime) {
      pollPad()
      if(!stepping)tick()
      acc-=frameTime
    }
    draw()
  }
  requestAnimationFrame(loop)
}
showKeys()
begin(0)
draw()
requestAnimationFrame(loop)
