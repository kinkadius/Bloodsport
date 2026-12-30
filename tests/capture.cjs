// Offline review of paired local play. Run from the game root with Playwright.
// node tests/capture.cjs [built-html] [new-output-folder]
// Only the built, self-contained HTML is read. The output contains a blind
// viewer, selected lossless frames and a separate machine-readable key.
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const {readFileSync,writeFileSync,mkdirSync} = require('node:fs')
const {resolve,dirname} = require('node:path')
const {pathToFileURL} = require('node:url')
const {chromium} = require('playwright')
const digest = input => createHash('sha256').update(input).digest('hex')
const html = readFileSync(process.argv[2] || 'Bloodsport.html','utf8')
const out = resolve(process.argv[3] || '.tools/exchange-review')
const roster = JSON.parse(html.match(/const payload = (.*);\n/)[1])
const lead = 10, length = 78, warmup = 32
const num = name => roster.roster.findIndex(f=>f.id===name)
const trials = []
for(const actor of ['sluice','wick'])for(const right of [false,true]) {
  const keeper=actor==='sluice', other=keeper?'wick':'sluice'
  const pair=right?[other,actor]:[actor,other]
  const forward=right?1:2, back=3-forward
  function add(move,test,keys,defend,events,gap=144,preferred=0) {
    const action=actor+'.'+move
    const record=roster.records.find(r=>r?.id===action)
    const first=lead+keys.length-1+record.phases.find(p=>p.kind==='active'||p.kind==='release').from
    const inputs=[]
    for(let i=0;i<length;i++){
      const masks=[keys[i-lead]||0,defend(i-first)]
      if(right)masks.reverse()
      const last=inputs.at(-1)
      if(last && last[1]===masks[0] && last[2]===masks[1])last[0]++
      else inputs.push([1,...masks])
    }
    for(const wall of [0,-1,1]){
      const code=digest(JSON.stringify([action,test,right,wall])).slice(0,4).toUpperCase()
      trials.push({code,action,test,actor,pair,wall,gap,inputs,first,events,primary:preferred===wall})
    }
  }
  const idle=()=>0, low=keeper?'heel_brake':'ankle_tap'
  const kick=[keeper?8200:40], edge=keeper?0:(right?-1:1)
  add(low,'hit',kick,idle,[1],144,edge)
  add(low,'guard',kick,d=>d>=-2 && d<=6?8|forward:0,[2],144,edge)
  add(low,'parry',kick,d=>d===0?8:0,[8],144,edge)
  add(low,'miss',kick,idle,[],keeper?281:209,edge)
  const grab=keeper?'lock_turn':'throw'
  add(grab,'throw against parry',[48],d=>d===0?back:0,[10,12],144,-edge)
  add(grab,'throw against down-back',[48],d=>d>=-2 && d<=3?forward|8:0,[10,12],144,edge || (right?-1:1))
  add(keeper?'spillway':'spark','projectile',[8,8|forward,16|forward],idle,[6,1],320,-edge)
  if(!keeper) {
    add('heel_drop','hit against down-back',[10240],d=>d>=-6 && d<=3?forward|8:0,[1],144,edge)
    add('heel_drop','guard',[10240],d=>d>=-2 && d<=4?forward:0,[2],144,0)
    add('heel_drop','parry',[10240],d=>d===0?back:0,[8],144,-edge)
  }
}
trials.sort((a,b)=>Number(b.primary)-Number(a.primary) || a.code.localeCompare(b.code))
assert.equal(new Set(trials.map(s=>s.code)).size,trials.length)
const primary=trials.filter(s=>s.primary).length

// Installed in the original module's scope. Leave the entire game renderer,
// contact geometry, event clock and camera in place. Hide only identifying text
// for the first pass. Use ?hud=1 after scoring for full production labels.
function install(samples,warmup,primary) {
  audible=false
  effectsOn=true
  const full=new URLSearchParams(location.search).has('hud')
  if(!full) {
    const paint=type
    type=(value,...args)=>{
      if(!names.includes(value) && !responses.includes(value) && args[1]!==632)
        paint(value,...args)
    }
  }
  const pick=$('sample'), seek=$('seek'), toggle=$('playClip')
  const all=samples.map(({code})=>code)
  for(const code of all)pick.add(new Option(code,code))
  const nativeRequest=window.requestAnimationFrame.bind(window)
  let current=-1, cursor=-1, start=0, running=false, auto=false, masks
  function prepare(index) {
    current=index
    pick.selectedIndex=index
    const s=samples[index]
    begin(1,true)
    wasm.bs_pair(ptr,...s.ids,1,0)
    const snap=snapshots.save()
    snap.state.p.x=s.wall<0?108:s.wall>0?1172-s.gap:640-Math.floor(s.gap/2)
    snap.state.cpu.x=snap.state.p.x+s.gap
    snapshots.restore(snap)
    masks=s.inputs.flatMap(([n,a,b])=>Array.from({length:n},()=>[a,b]))
    seek.max=masks.length-1
    for(let i=0;i<warmup;i++)step([0,0])
    cursor=-1
    $('position').textContent=(index+1)+' / '+samples.length
  }
  function step(input) {
    match=advancePair(...input)
    t=match.sim_tick
    timeline.record(match)
    offlineThrough=t-1
  }
  function show(index,frame) {
    if(index!==current || frame<cursor)prepare(index)
    while(cursor<frame)step(masks[++cursor])
    draw()
    seek.value=cursor
    $('counter').textContent=String(cursor).padStart(2,'0')+' / '+seek.max
    ctx.canvas.setAttribute('aria-label','Sample '+all[current])
  }
  function play(on) {
    running=on
    toggle.textContent=on?'Pause':'Play'
    start=performance.now()-cursor*1000/60
  }
  function animate(now) {
    if(running) {
      const next=Math.max(0,Math.floor((now-start)*.06))
      const loops=Math.floor(next/masks.length)
      const index=auto?(current+loops)%samples.length:current
      if(loops)start+=loops*masks.length*1000/60
      if(loops || next!==cursor)show(index,next%masks.length)
    }
    nativeRequest(animate)
  }
  function move(delta) {
    show((current+delta+samples.length)%samples.length,0)
    play(running)
  }
  function change(delta) {
    play(false)
    show(current,(cursor+delta+masks.length)%masks.length)
  }
  pick.onchange=()=>{show(pick.selectedIndex,0);play(running)}
  $('prev').onclick=()=>move(-1)
  $('next').onclick=()=>move(1)
  $('backOne').onclick=()=>change(-1)
  $('aheadOne').onclick=()=>change(1)
  toggle.onclick=()=>play(!running)
  $('cycle').onclick=event=>{
    auto=!auto
    event.target.textContent=auto?'Cycle all':'Loop one'
    if(auto)play(true)
  }
  seek.oninput=()=>{play(false);show(current,+seek.value)}
  window.addEventListener('keydown',event=>{
    event.stopImmediatePropagation()
    if(event.key===' ')play(!running)
    else if(event.key==='ArrowLeft')change(-1)
    else if(event.key==='ArrowRight')change(1)
    else if(event.key==='ArrowUp')move(-1)
    else if(event.key==='ArrowDown')move(1)
    else return
    event.preventDefault()
  },true)
  $('setSize').textContent='First pass 01–'+primary+'   /   '+(full?'Full HUD':'Blind')+'   /   Muted'
  show(0,0)
  play(true)
  nativeRequest(animate)
  window.review={
    sample(index,frame) {play(false);show(index,frame);return ctx.canvas.toDataURL().split(',')[1]},
    trace(index) {
      play(false)
      prepare(index)
      const events=[],cels=[[],[]],moves=new Set()
      for(let i=0;i<masks.length;i++) {
        show(index,i)
        if(t-1!==warmup+i || !ctx.getTransform().isIdentity || match.practice || !effectsOn || audible)
          throw Error('Invalid playback at '+all[index]+' / '+i)
        for(const event of eventsFor(match)) events.push({...event,display:i})
        for(const [n,f] of [match.p,match.cpu].entries()){
          const track=cels[n],key=celKey(f,n?match.p:match.cpu)
          const id=f.throw_phase===1 || f.throw_phase===2 || f.throw_phase===4?
            sprites[f.id].grip?.id:f.attack?payload.records[f.record]?.id:null
          if(id)moves.add(id)
          if(track.at(-1)?.cel===key)track.at(-1).ticks++
          else track.push({start:i,ticks:1,cel:key})
        }
      }
      return {events,cels,moves:[...moves]}
    }
  }
}

const controls=`<style>
main{width:min(100vw,1280px,calc(177.77dvh - 190px))}
main>header,main>footer,main>#lab,#start{display:none!important}
#station{margin:10px auto;font:14px ui-monospace,monospace;letter-spacing:.03em}
#station div{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:5px 0}
#station button,#station select{background:#140000;color:red;border:1px solid #850000;font:inherit;padding:6px 10px;text-transform:none}
#station button:hover,#station button:focus-visible{border-color:red;background:#380000}
#station #playClip{min-width:71px}#station input{accent-color:red;flex:1}
#setSize{margin-left:auto}#station span{white-space:pre}
@media(max-width:750px){#setSize,#position{display:none}#station{font-size:12px}}
</style><section id="station"><div>
<button id="prev" aria-label="Previous sample">↑</button><select id="sample" aria-label="Sample"></select><button id="next" aria-label="Next sample">↓</button>
<span id="position"></span><button id="cycle">Loop one</button>
<span id="setSize"></span></div><div>
<button id="playClip">Pause</button><button id="backOne">−1</button><button id="aheadOne">+1</button>
<input type="range" id="seek" aria-label="Frame" min="0"><span id="counter"></span><span>60 Hz</span></div></section>`
const entries=trials.map(({code,pair,wall,gap,inputs})=>({code,ids:pair.map(num),wall,gap,inputs}))
const end='draw()\nrequestAnimationFrame(loop)'
assert.ok(html.includes(end))
const viewer=html.replace('</main>',()=>controls+'</main>')
  .replace(end,()=>';('+install+')('+JSON.stringify(entries)+','+warmup+','+primary+')')
  .replace(/<title>.*?<\/title>/,'<title>Rooftop • Review</title>')
mkdirSync(dirname(out),{recursive:true})
mkdirSync(out)
mkdirSync(out+'/proof')
mkdirSync(out+'/hud')
writeFileSync(out+'/proof/index.html',viewer)

async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:850}})
    const errors=[]
    page.on('pageerror',e=>{console.error(e);errors.push(e.message)})
    const url=pathToFileURL(out+'/proof/index.html').href
    const load=async suffix=>{
      await page.goto(url+suffix)
      await page.waitForFunction(()=>!!window.review,null,{timeout:12000})
    }
    const capture=async (folder,index,frame)=>{
      const data=await page.evaluate(([i,n])=>review.sample(i,n),[index,frame])
      writeFileSync(out+'/'+folder+'/'+trials[index].code+'-'+String(frame).padStart(2,'0')+'.png',Buffer.from(data,'base64'))
      return data
    }
    await load('')
    // Inspect near misses, corner throws and contact silhouettes before
    // and after the event. Keep filenames neutral for independent scoring.
    const extra={FBD3:[12,14,18,20],'215C':[12,14,18,20],'7D50':[42],
      '5C64':[14,15],'52AC':[14,15],'0034':[16,20,21],BB32:[16,20,21],
      '4CE2':[12,18],'5530':[12,18],'51B9':[16],'313C':[16]}
    for(const [i,s] of trials.entries()) {
      const info=await page.evaluate(i=>review.trace(i),i)
      assert.deepEqual(info.events.map(e=>e.kind),s.events,s.code+' '+s.action+' '+s.test+' '+JSON.stringify(info.events))
      assert.ok(info.moves.includes(s.action),s.action+' '+info.moves)
      if(!s.test.startsWith('projectile') && s.events.length)assert.equal(info.events[0].display,s.first)
      Object.assign(s,info)
      const contact=info.events.at(-1)?.display??s.first
      s.inspect=[...new Set([s.first+2,contact+2])]
      if(s.primary){
        for(const n of s.inspect)await capture('proof',i,n)
        if(i<2)await capture('proof',i,0)
      }
      for(const n of extra[s.code]||[])await capture('proof',i,n)
    }
    await load('?hud=1')
    for(const [i,s] of trials.entries())if(s.primary){
      for(const n of s.inspect)await capture('hud',i,n)
    }
    assert.deepEqual(errors,[])
    const key={htmlSha256:digest(html),viewerSha256:digest(viewer),versions:roster.versions,
      browser:browser.version(),warmup,lead,length,primary,mode:1,
      geometry:roster.roster.filter(f=>['wick','sluice'].includes(f.id)).map(({id,animation:a})=>({id,scale:a.scale,lighting:a.lighting,cuts:a.cuts})),
      samples:trials}
    writeFileSync(out+'/key.json',JSON.stringify(key,null,2)+'\n')
    console.log(primary,'primary /',trials.length,'total ×',length,'frames with matched events and actions')
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
