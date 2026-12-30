// Exercise the shipped Blood step and presentation queue in an offline page.
// Replace audio with a log and count actual results panels only in this test.
const {chromium}=require('playwright')
const {readFileSync}=require('node:fs')
const assert=require('node:assert/strict')
const path=require('node:path')

function exercise() {
  begin(1,true)
  const calls=[],open=results
  sound=kind=>calls.push(kind)
  results=()=>{calls.push('result');open()}
  const display=()=>JSON.stringify([match,t,response,responseUntil,overlay,calls,
    document.body.innerText,$('game').toDataURL()])
  const before=display()
  // A reproducible final-round setup. Use real paired inputs through the KO.
  const checkpoint=snapshots.save()
  Object.assign(checkpoint.state.p,{x:550,wins:1})
  Object.assign(checkpoint.state.cpu,{x:700,hp:1})
  function replay(n,attack=16,defense=0) {
    snapshots.restore(checkpoint)
    const events=[]
    let latest
    for(let i=0;i<n;i++) {
      latest=advancePair(i?0:attack,defense)
      timeline.record(latest)
      events.push(...eventsFor(latest))
    }
    return {latest,events}
  }
  const first=replay(10)
  const silent=display()===before
  const prediction=replay(125)
  const repeat=replay(125)
  const stillSilent=display()===before
  // An empty corrected tick must withdraw both the strike and later result.
  replay(10,0)
  present(124)
  const withdrawn=display()===before
  timeline=eventTimeline()
  replay(125)
  const corrected=replay(125,16,2)
  match=corrected.latest
  present(3)
  const early=calls.slice()
  present(124)
  const guard=calls.splice(0)
  // New match. Confirm through the KO but hold back the terminal tick.
  timeline=eventTimeline()
  match=replay(125).latest
  present(123)
  draw() // A redraw must not promote a speculative terminal tick.
  const waiting=[overlay,...calls]
  present(124)
  match=replay(125).latest
  present(124)
  draw()
  return {first:first.events,prediction:prediction.events,repeat:repeat.events,
    silent,stillSilent,withdrawn,early,guard,waiting,calls,overlay}
}
async function test() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true}),errors=[]
    page.on('pageerror',e=>errors.push(e))
    const html=readFileSync(path.resolve(__dirname,'../Bloodsport.html'),'utf8')
      .replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',()=> '\nwindow.exercise='+exercise.toString()+'\n</script>')
    await page.setContent(html)
    await page.waitForFunction(()=>!!window.exercise,null,{polling:25,timeout:5000})
    const r=await page.evaluate(()=>window.exercise())
    assert.deepEqual(errors,[])
    assert.ok(r.silent && r.stillSilent && r.withdrawn)
    assert.deepEqual(r.first.map(e=>e.kind),[1,7])
    assert.deepEqual(r.prediction,r.repeat)
    assert.deepEqual(r.prediction.map(e=>e.id),['4:1:0','4:1:1','124:1:0'])
    assert.deepEqual(r.early,[])
    assert.deepEqual(r.guard,[2])
    assert.deepEqual(r.waiting,['',1,7])
    assert.deepEqual(r.calls,[1,7,'result'])
    assert.equal(r.overlay,'end')
    console.log('Silent headless ticks, stable IDs, withdrawn KO, corrected guard and one confirmed result passed')
  } finally {await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
