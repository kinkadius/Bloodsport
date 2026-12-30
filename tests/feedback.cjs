// Offline game, real canvas and event queue. Drive exact input ticks and log
// sound dispatches. Test the synth separately with a non-playing audio graph.
const assert=require('node:assert/strict')
const {readFileSync,writeFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {chromium}=require('playwright')

async function exercise(samples) {
  function check(ok,why){if(!ok)throw new Error(why)}
  const png=()=>ctx.canvas.toDataURL()
  const frames={},sounds=[],synth=sound
  sound=k=>sounds.push(k)
  const flipEffects=()=>$('effects').click()
  const close=()=>{
    begin(1,true)
    const start=snapshots.save()
    Object.assign(start.state.p,{x:550,wins:1})
    Object.assign(start.state.cpu,{x:700,hp:1})
    return start
  }
  const checkpoint=close()
  const paint=hud, announce=banner
  let shown, message
  hud=(players,...args)=>{shown=players.map(p=>p.wins);paint(players,...args)}
  banner=(text,...args)=>{message=text;announce(text,...args)}
  // Simulate an already confirmed first win before submitting round two.
  roundDecision={...decision(checkpoint.state),tick:-2}

  function replay(n,attack=16,defense=0) {
    snapshots.restore(checkpoint)
    for(let i=0;i<n;i++) {
      match=advancePair(i?0:attack,defense)
      timeline.record(match)
    }
    t=match.sim_tick
    draw()
    return png()
  }
  // Real canvas comparison includes world translation, HUD and result banner.
  const predicted=replay(5)
  check(shown.join()==='1,0' && message===undefined,'speculative win or premature banner')
  check(timeline.visuals(4).length===1 && match.phase===2 && roundDecision.tick===-2,'prediction')
  check(replay(5)===predicted,'camera accumulated')
  flipEffects()
  check(png()!==predicted,'switch did not remove the impact')
  flipEffects()
  check(png()===predicted,'FX reset changed age')
  replay(125)
  check(!overlay && !committedResult && !sounds.length,'premature finish')
  const withdrawn=replay(5,0)
  check(!timeline.visuals(4).length && roundDecision.tick===-2,'stale impact')
  close()
  roundDecision={...decision(checkpoint.state),tick:-2}
  check(replay(5,0)===withdrawn,'withdrawal differs from clean rendering')
  replay(125)
  replay(5,16,2)
  present(4)
  check(sounds.join()==='2' && timeline.visuals(4)[0].kind===2,'guard correction')
  close()
  sounds.length=0
  replay(5)
  present(4)
  const result=roundDecision
  draw()
  check(png()!==predicted && result.tick===4 && result.rule===1 && shown.join()==='2,0' && message==='K.O.','confirmed KO')
  replay(125)
  present(124)
  replay(125)
  present(124)
  check(sounds.join()==='1,7' && overlay==='end','duplicate dispatch')
  check(JSON.stringify(committedResult)===JSON.stringify(result),'result drift')
  check(!timeline.visuals(124).length,'persistent impact')
  close()
  check(!committedResult && !roundDecision && !overlay,'reset')
  // Compare every named field after each rendered update, including hitstop.
  let ticks=0
  for(const {id,pair,gap,inputs,wall,log,frames:stills} of samples) {
    const expected=[]
    for(const enabled of [true,false]) {
      if(effectsOn!==enabled)flipEffects()
      begin(1,true)
      sounds.length=0
      wasm.bs_pair(ptr,...pair.map(id=>payload.roster.findIndex(f=>f.id===id)),4,gap)
      const setup=snapshots.save()
      if(wall) {
        setup.state.p.x=wall<0?108:1172-gap
        setup.state.cpu.x=setup.state.p.x+gap
        snapshots.restore(setup)
      }
      for(const [n,a,b] of [[10,0,0],...inputs])for(let i=0;i<n;i++) {
        match=advancePair(a,b)
        t=match.sim_tick
        timeline.record(match)
        offlineThrough=t-1
        draw()
        const actual=snapshots.save()
        if(enabled) {
          expected.push(actual)
          for(const [key,at] of Object.entries(stills))if(at===t-1)frames[key]=png().split(',')[1]
        } else {
          check(!snapshots.compare(expected[t-1],actual),id+' changed at '+t)
          ticks++
        }
        check(ctx.getTransform().isIdentity,'camera transform leaked')
      }
      check(sounds.join()===log.map(e=>e.kind).join(),id+' missing or repeated sound')
    }
  }
  // Render one cue per private graph. No system audio is played.
  const levels=[]
  for(const kind of [1,2,8,10,12]) {
    audio=new OfflineAudioContext(1,12000,24000)
    sample=audio.createBuffer(1,12000,24000)
    synth(kind)
    const pcm=(await audio.startRendering()).getChannelData(0)
    levels.push(pcm.reduce((n,v)=>n+Math.abs(v),0))
  }
  check(levels.every(n=>n>0) && new Set(levels).size===5,'missing or identical tones')
  return {frames,ticks,result}
}
async function run(){
  const root=resolve(__dirname,'..')
  const read=name=>readFileSync(resolve(root,name),'utf8')
  const candidate='assets/candidates/MON-213/v02/'
  const {samples}=JSON.parse(read(candidate+'key.json'))
  assert.equal(read('src/feedback.js'),read(candidate+'feedback.js'))
  const html=read('Bloodsport.html')
  for(const name of ['snapshots','events','feedback','play'])assert.ok(html.includes(read('src/'+name+'.js')),name)
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true}), errors=[]
    page.on('pageerror',e=>errors.push(e))
    await page.setContent(html.replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',()=> '\nwindow.exercise='+exercise.toString()+'\n</script>'))
    await page.waitForFunction(()=>!!window.exercise,null,{polling:25,timeout:5000})
    const {frames,ticks,result}=await page.evaluate(samples=>window.exercise(samples),samples)
    assert.deepEqual(errors,[])
    assert.equal(Object.keys(frames).length,14)
    assert.equal(result.p.wins,2)
    assert.equal(result.cpu.hp,0)
    for(const [key,data] of Object.entries(frames))
      writeFileSync(resolve(root,'.tools/impact-'+key+'.png'),Buffer.from(data,'base64'))
    console.log(ticks,'FX on/off tick comparisons, 14 captures, offline audio, redraw, withdrawn KO and confirmed result passed')
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
