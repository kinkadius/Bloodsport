// Practice reads the latest Blood state. The only history is the engine's
// nine input samples, including ticks spent in stop or global freeze.
const lab=$('lab')
const kits=payload.kitIds
const sampleBook=kits.indexOf('sample')
function trialText(f) {
  if(book)return 'MP up close · Step through the gap'
  const fighter=payload.roster[f.id]
  if(!f.art)return fighter.trial
  const art=fighter.arts[f.art]
  return art.name+' · '+commandText(art.command)
}
let book=0, showBoxes=null
const boxesVisible=()=>showBoxes??stepping
function inspect(open) {
  lab.hidden=!open
  $('inspect').setAttribute('aria-expanded',String(open))
}
function configurePractice(open) {
  $('inspect').hidden=mode<2
  inspect(mode>=2 && open)
  $('swap').hidden=mode===1 || book!==0
  $('trial').textContent=trialText(match.p)
  $('dummy').textContent=recorder.toggleLabel()
  for(const [i,button] of [...$('kits').children].entries())button.setAttribute('aria-pressed',String(i===0?!book&&!selectedPair:button.dataset.book===String(book||(selectedPair?match.p.book:0))))
}
function stepPractice() {
  if(mode<2 || bindings.open || (overlay && overlay!=='pause'))return
  if(overlay)closePanel()
  inspect(true)
  stepping=true
  tick()
  draw()
}
function resumePractice() {
  if(overlay)closePanel()
  discardUnplayed()
  stepping=false
  draw()
}
function changeDummy(){begin(mode===2?3:2)}
$('inspect').onclick=()=>{inspect(lab.hidden);draw()}
$('run').onclick=()=>{
  if(stepping || overlay==='pause')resumePractice()
  else {stepping=true;draw()}
}
$('step').onclick=stepPractice
$('reset').onclick=()=>begin(mode)
$('dummy').onclick=changeDummy
$('boxes').onclick=()=>{
  showBoxes=!boxesVisible()
  draw()
}
const [pairButton,sampleButton]=$('kits').children
let selectedPair
pairButton.onclick=()=>{
  if(selectedPair)({seats,arts}=selectedPair)
  selectedPair=null
  book=0
  begin(mode)
}
sampleButton.dataset.book=sampleBook
sampleButton.onclick=()=>{book=sampleBook;begin(mode)}
// Quick drills use real packages, with the opposite starter in the other slot.
for(const [i,f] of payload.roster.entries()) {
  if(!f.playable || !f.drillAgainst)continue
  const opponent=payload.roster.findIndex(p=>p.id===f.drillAgainst && p.playable)
  if(opponent<0)continue
  const button=document.createElement('button')
  button.textContent=f.name
  button.dataset.book=f.book
  button.onclick=()=>{
    selectedPair??={seats,arts}
    seats=[i,opponent]
    arts=[0,0]
    book=0
    begin(mode)
  }
  sampleButton.before(button)
}
function escapeText(value) {
  return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
}
function commandText(command,mirror=false) {
  const parts=command.match(/^(\d+)(P|K|PP|KK)$/)
  if(!parts)return command
  const directions=[...(mirror?'↘↓↙→·←↗↑↖':'↙↓↘←·→↖↑↗')]
  const motion=[...parts[1]].filter(n=>n!=='5').map(n=>directions[Number(n)-1])
  return (motion.length?motion.join(' ')+' + ':'')+({P:'Punch',K:'Kick',PP:'Two punches',KK:'Two kicks'})[parts[2]]
}
function kitGuide(f) {
  const art=book?null:payload.roster[f.id].arts[f.art]
  const moves=payload.records.filter(m=>m && m.fighterId===kits[f.book] &&
    (!m.mechanics?.super || !art || m.id===art.id))
  const rows=moves.map(m=>{
    const runs=frameIntervals(m.phases)
    const o=m.outcomes, hits=m.mechanics?.hits || m.phases.filter(p=>p.kind==='active').length
    const contact=m.phases[0].kind==='action'?['—','—','—','—']:
      [o.hitstop,o.hitstun,o.blockstun,o.damage+(hits>1?' × '+hits:'')]
    return '<tr data-move="'+escapeText(m.id)+'">'+[m.name,commandText(m.input.command),runs,
      m.phases.at(-1).to+1,...contact,m.resources.cost].map(cell=>'<td>'+escapeText(cell)+'</td>').join('')+'</tr>'
  }).join('')
  const air=moves.some(m=>m.input.posture==='airborne')
  const action=moves.some(m=>m.phases[0].kind==='action')
  return '<p>60 Hz · Directions face right. Reverse left and right when facing left.</p>'+
    '<table><thead><tr><th>Move</th><th>Input</th><th>Action frames</th><th>Free</th><th>Stop</th><th>Hitstun</th><th>Block</th><th>Damage</th><th>Cost</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    '<p>5 neutral · 2 down · '+(air?'8 airborne · ':'')+'236 ↓ ↘ → · 623 → ↓ ↘ · P punch · K kick</p>'+
    '<p>S startup · A active · G gap · P projectile release · R recovery · '+(action?'N non-striking action · ':'')+
    'Free is the first action after an uninterrupted move.'+(air?' Landing interrupts airborne attacks.':'')+'</p>'+
    '<div class="route"><h2>'+escapeText(trialText(f))+'</h2><p>Hold back to guard or down-back to guard low. Tap forward or down to parry. LP + LK escapes a catch.</p></div>'
}

const arrows=['·','←','→','','↑','↖','↗','','↓','↙','↘']
function historyCell(cell,word,tick) {
  if(tick<0) {
    cell.setAttribute('aria-hidden','true')
    cell.removeAttribute('title')
    cell.textContent=''
    return
  }
  const face=word&32768?'◂':'▸'
  const direction=word&256?(word&15?arrows[word&15]:'')+'G':arrows[word&15]
  const row=i=>[0,1,2].map(j=>word&actionBits[i+j]?'LMH'[j]:'·').join('')
  const text=face+direction+'\n'+row(4)+'\n'+row(7)
  // Offsets are stable as the history scrolls. Avoid touching the DOM
  // repeatedly for a standing dummy or a held direction.
  if(cell.textContent===text)return
  cell.removeAttribute('aria-hidden')
  const held=actions.slice(0,10).filter((_,i)=>word&actionBits[i])
  if(word&256)held.push('Dummy guard')
  cell.title='Facing '+(word&32768?'left':'right')+' · '+(held.join(' + ')||'Neutral')
  cell.textContent=text
}
function makeReadout(section,side) {
  section.innerHTML='<div class="labLine"><b class="side">'+side+'</b><b class="moveName"></b><b class="phase"></b></div>'+
    '<div class="labLine meta"><span></span><span></span><span></span></div>'+
    '<div class="labLine intervals" title="Startup, active, gap, recovery and first free frame on miss"><span></span><span></span></div>'+
    '<div class="cancels"></div><div class="labHistory" aria-label="Input history, oldest first"><span>↔\nP\nK</span>'+'<span></span>'.repeat(9)+'</div>'
  const [title,meta,frames,cancels,history]=section.children
  return (f,v,tick)=>{
    title.children[1].textContent=v.name
    const phase=title.lastElementChild
    phase.textContent=v.phase+(v.firstFree?' F'+(f.attack?f.age:f.throw_age):'')
    phase.classList.toggle('threat',v.phase==='ACTIVE'||v.phase==='RELEASE')
    meta.children[0].textContent='Action '+f.action_ticks
    meta.children[1].textContent='Stop '+f.stop
    meta.children[2].textContent='X '+f.x+'  Y '+f.y
    const last=f.last_posture?['','Stand','Crouch','Air'][f.last_posture]+' −'+f.last_damage+' HP  +'+f.last_stun+' stun':'—'
    frames.firstElementChild.textContent=v.intervals||last
    frames.lastElementChild.textContent=v.firstFree?'Free '+v.firstFree:
      f.dizzy?'Dizzy '+f.dizzy:f.juggle?'Juggle '+f.juggle:f.stun_gauge+'/'+f.stun_limit
    cancels.textContent='Cancel  '+v.legal
    for(let i=0;i<9;i++)historyCell(history.children[9-i],f['history_'+i],tick-i-1)
  }
}
const playerReadout=makeReadout($('playerView'),'P1')
const dummyReadout=makeReadout($('dummyView'),'CPU')
function practiceReadout(g,views) {
  $('boxes').setAttribute('aria-pressed',String(boxesVisible()))
  $('run').textContent=stepping||overlay==='pause'?'Resume':'Pause'
  $('simTick').textContent='Tick '+g.sim_tick
  $('freeze').textContent='Freeze '+g.freeze
  playerReadout(g.p,views[0],g.sim_tick)
  dummyReadout(g.cpu,views[1],g.sim_tick)
}

// Draw in world space, before removing the camera shake transform. Black
// keylines keep the dashed hurt and solid attack outlines visible on red.
function collisionOverlay(views) {
  ctx.save()
  for(const hurt of [true,false])for(const [i,v] of views.entries())for(const b of v.boxes) {
    if((b.kind==='hurt')!==hurt)continue
    const y=floor-b.y-b.h
    ctx.setLineDash(hurt?[9,5]:[])
    ctx.fillStyle=hurt?'#ff000018':'#ff000049'
    ctx.fillRect(b.x,y,b.w,b.h)
    for(const [ink,width] of [[black,6],[red,2]]) {
      ctx.strokeStyle=ink
      ctx.lineWidth=width
      ctx.strokeRect(b.x,y,b.w,b.h)
    }
    const tag=(i?'2 ':'1 ')+b.kind.toUpperCase()
    const x=b.x+b.w/2
    const top=hurt?y-22:y+b.h+3
    box(x-36,top,72,19,hurt?black:red)
    type(tag,x,top+4,1.5,{align:.5,weight:.24,ink:hurt?red:black})
  }
  ctx.restore()
}
