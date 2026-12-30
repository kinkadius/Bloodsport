// The shipped module runs offline. Only the test controls delivery order.
// Check every confirmed boundary against a separate Node WebAssembly run.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {chromium}=require('playwright')

function exercise({trace,remote}) {
  function check(ok,why){if(!ok)throw new Error(why)}
  const {setup,pairs}=trace
  const ids=setup.fighters.map(id=>payload.roster.findIndex(f=>f.id===id))
  seats=ids.slice()
  begin(1,true)
  wasm.bs_pair(ptr,...ids,setup.mode,setup.distance)
  wasm.bs_arts(ptr,...setup.arts)
  const start=snapshots.save()
  start.state.seed=setup.seed
  snapshots.restore(start)
  const create=()=>rollbackDriver({snapshots,step:advancePair,clean:wasm.bs_clean,
    timeline,remote,capacity:8,maxLead:6})
  const driver=create()
  const frames=[snapshots.save()],events=[],sounds=[]
  const original=sound
  sound=kind=>sounds.push(kind)
  const ri=remote-1,li=1-ri
  function render() {
    match=state()
    t=match.sim_tick
    draw()
  }
  for(let first=0;first<pairs.length;first+=6) {
    const batch=pairs.slice(first,first+6)
    const deliveries=batch.map((pair,i)=>[first+i,pair[ri]])
    const prior=sounds.length
    for(const pair of batch) {
      const r=driver.advance(pair[li])
      check(r.status==='ok' && r.events.length===0,'unexpected speculative dispatch')
    }
    render()
    // Newer inputs arrive before the oldest. The first gap still bars
    // confirmation, even when all the later predictions were correct.
    const delayed=deliveries.filter((_,i)=>i%2)
    if(delayed.length) {
      const r=driver.receive(delayed.reverse())
      check(r.status==='ok' && r.confirmed===first-1 && !r.events.length,'gap')
    }
    const r=driver.receive(deliveries.filter((_,i)=>!(i%2)).reverse())
    check(r.status==='ok' && r.confirmed===first+batch.length-1,'confirmation')
    check(sounds.length===prior,'a silent step dispatched audio')
    for(let i=1;i<batch.length;i++)frames.push(driver.checkpoint(first+i))
    frames.push(snapshots.save())
    events.push(...r.events)
    publishEvents(r.events)
    render()
  }
  const stats=driver.stats()
  sound=original
  return {frames,events,sounds,stats}
}

// Render both sides of the false finish. Leave the actual result dialog
// and confirmed event publisher in place and count their calls.
function finishMatch({trace,gaps,limit,avertedKO}) {
  const {setup,pairs}=trace
  seats=setup.fighters.map(id=>payload.roster.findIndex(f=>f.id===id))
  arts=setup.arts.slice()
  begin(1,true)
  const remote=setup.fighters.indexOf('rei'),local=1-remote
  const driver=rollbackDriver({snapshots,step:advancePair,clean:wasm.bs_clean,
    timeline,remote:remote+1,capacity:limit})
  const sounds=[],events=[],original=sound,show=results
  let dialogs=0,withdrawn=false
  sound=kind=>sounds.push(kind)
  results=()=>{dialogs++;show()}
  function render() {
    match=state()
    t=match.sim_tick
    draw()
  }
  function publish(r) {
    if(r.status!=='ok')throw Error(r.status)
    events.push(...r.events)
    publishEvents(r.events)
  }
  for(let i=0;i<pairs.length;) {
    const size=gaps[i]
    if(!size) {
      publish(driver.advance(pairs[i][local],pairs[i][remote]))
      i++
      continue
    }
    const pending=[]
    for(let n=i;n<i+size;n++) {
      const r=driver.advance(pairs[n][local])
      if(r.events.length||r.status!=='ok')throw Error('Speculative event')
      pending.unshift([n,pairs[n][remote]])
    }
    render()
    if(dialogs||committedResult)throw Error('Premature match result')
    if(i===avertedKO && (match.phase!==2||roundDecision?.tick===i))
      throw Error('Expected a speculative KO only')
    publish(driver.receive(pending))
    publish(driver.receive(pending))
    render()
    if(i===avertedKO)withdrawn=match.phase===1&&match.finish_tick!==i
    i+=size
  }
  render()
  sound=original
  results=show
  return {events,sounds,dialogs,withdrawn,overlay,result:committedResult,frame:snapshots.save()}
}

async function verify() {
  const {readReplay,runReplay,firstDivergence}=await import('../tools/replay.mjs')
  const {eventTimeline}=await import('../src/events.js')
  const trace=readReplay(),expected=runReplay(trace)
  const line=eventTimeline()
  for(const frame of expected.slice(1))line.record(frame.state)
  const events=line.confirm(trace.pairs.length-1)
  const tones=events.filter(e=>e.kind!==14).map(e=>e.kind===15?2:e.kind)
  assert.ok(events.length && expected.some(s=>s.state.freeze>0))
  assert.ok(expected.some(s=>s.state.p.dir!==expected[0].state.p.dir))
  const html=readFileSync(resolve(__dirname,'../Bloodsport.html'),'utf8')
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true}),errors=[]
    page.on('pageerror',e=>errors.push(e))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await page.setContent(html.replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',()=> '\nwindow.exercise='+exercise+'\nwindow.finishMatch='+finishMatch+'\n</script>'))
    await page.waitForFunction(()=>!!window.exercise,null,{polling:25,timeout:6000})
    for(const remote of [1,2]) {
      const {frames,stats,events:actual,sounds}=await page.evaluate(input=>window.exercise(input),{trace,remote})
      assert.equal(frames.length,expected.length)
      assert.deepEqual(firstDivergence(trace,expected,frames),null)
      assert.deepEqual(actual,events)
      assert.deepEqual(sounds,tones)
      assert.equal(stats.confirmed,trace.pairs.length-1)
      assert.ok(stats.rewinds>0 && stats.maxDepth<=6)
      console.log('Delayed P'+remote,frames.length,'boundaries,',events.length,'events,',
        stats.rewinds,'rewinds,',stats.replaySteps,'replayed steps matched the clean run')
    }
    const {delayedMatch}=await import('./forced-rollback.mjs')
    for(const seat of [1,2]) {
      const scenario=delayedMatch(seat),clean=runReplay(scenario.trace)
      const line=eventTimeline()
      for(const {state} of clean.slice(1))line.record(state)
      const events=line.confirm(clean.length-2)
      const final=await page.evaluate(s=>window.finishMatch(s),scenario)
      assert.ok(final.withdrawn)
      assert.deepEqual(final.frame,clean.at(-1))
      assert.deepEqual(final.events,events)
      assert.deepEqual(final.sounds,events.filter(e=>e.kind!==14).map(e=>e.kind===15?2:e.kind))
      assert.deepEqual(final.result,events.at(-1).result)
      assert.deepEqual([final.dialogs,final.overlay,final.result.winner],[1,'end',seat])
      console.log('P'+seat,'wins once after the predicted KO was reversed,',final.sounds.length,'sound calls')
    }
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
}
verify().catch(err=>{console.error(err);process.exitCode=1})
