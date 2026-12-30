// Run after ./build.sh. Offline page, synthetic keyboard/controller reports,
// explicit presentation times. Playback exercises the shipped tick and draw.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {chromium}=require('playwright')

async function verify() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({viewport:{width:1280,height:832}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    const html=readFileSync(resolve(__dirname,'../Bloodsport.html'),'utf8')
      .replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',`
        let clock=0
        Object.defineProperty(navigator,'getGamepads',{value:()=>window.pads||[]})
        window.trace=n=>Array.from({length:n},()=>{
          loop(clock+=1000/60+.001)
          return state()
        })
        window.inspectTick=()=>state()
        window.drillLabel=()=>recorder.label()
      </script>`)
    await page.setContent(html)
    await page.waitForFunction(()=>window.inspectTick!==undefined,null,{polling:30,timeout:5000})
      .catch(e=>{throw errors[0]||e})
    const click=id=>page.locator('#'+id).click()
    const press=k=>page.keyboard.press(k)
    const read=()=>page.evaluate(()=>window.inspectTick())
    const run=n=>page.evaluate(n=>window.trace(n),n)
    const label=()=>page.evaluate(()=>window.drillLabel())
    const step=async()=>{await press('.');return read()}
    const pad=buttons=>page.evaluate(pressed=>{
      window.pads=[{connected:true,id:'test',mapping:'standard',axes:[0,0],
        buttons:Array.from({length:16},(_,i)=>({pressed:pressed.includes(i)}))}]
    },buttons)
    async function setup(id,delay=0,seed=1,meter=0) {
      await click('script')
      await page.selectOption('#reaction',id)
      if(await page.isEnabled('#delay'))await page.fill('#delay',String(delay))
      if(id==='mix')await page.fill('#mixSeed',String(seed))
      await page.selectOption('#range','1')
      await page.selectOption('#fill',String(meter))
      await page.getByText('Apply & reset',{exact:true}).click()
      assert.equal((await read()).sim_tick,0)
    }
    async function capture(script,delay,keys,n=12,seed=1) {
      await setup(script,delay,seed)
      await click('record')
      const start=await read()
      assert.equal(start.practice,3)
      assert.equal(start.p.meter+start.cpu.meter,0)
      for(const key of keys)await press(key)
      const first=await step()
      await click('run')
      const trace=[first,...await run(n-1)]
      await click('record')
      assert.equal(trace.at(-1).sim_tick,n)
      assert.deepEqual(await read(),trace.at(-1))
      return {start,trace}
    }
    async function replay({start,trace},swap,flip) {
      for(const [id,value] of [['swapTracks',swap],['flipTracks',flip]]) {
        if((await page.getAttribute('#'+id,'aria-pressed')==='true')!==value)await click(id)
      }
      await click('replay')
      const initial=await read()
      const a=swap?'cpu':'p',d=swap?'p':'cpu'
      assert.equal(initial[a].id,start.p.id)
      assert.equal(initial[d].id,start.cpu.id)
      assert.equal(initial[a].dir,flip?-start.p.dir:start.p.dir)
      assert.equal(initial[a].x,flip?1280-start.p.x:start.p.x)
      await press('Space') // a live input cannot corrupt either replay track
      const played=await run(trace.length)
      if(!flip&&!swap) {
        assert.deepEqual(initial,start)
        assert.deepEqual(played,trace)
      }
      for(const [tick,g] of played.entries()) {
        const expected=trace[tick]
        assert.equal(g.event,expected.event,'event at '+tick)
        for(const [side,role] of [[a,'p'],[d,'cpu']]) {
          const source=expected[role],target=g[side]
          const mask=source.previous
          assert.equal(target.previous,flip&&(mask&3)?mask^3:mask,'mask at '+tick)
          assert.equal(target.input_dir,flip?-source.input_dir:source.input_dir)
          assert.equal(target.x,flip?1280-source.x:source.x)
          for(const field of ['hp','meter','action_ticks','attack','stun','stop','throw_phase','parry_stop','guard','crouch'])
            assert.equal(target[field],source[field],field+' at '+tick)
        }
      }
      assert.deepEqual((await run(2)).at(-1),played.at(-1),'replay must stop exactly at its final tick')
    }

    await click('drill')
    const clean=await capture('parry',0,'u')
    const impact=clean.trace.findIndex(g=>g.event===8)
    assert.ok(impact>1)
    assert.equal(clean.trace[1].cpu.parry_clean,1)
    assert.equal(clean.trace[impact].cpu.parry_stop,1)
    async function allSides(take) {
      for(const swap of [false,true])for(const flip of [false,true])await replay(take,swap,flip)
    }
    await allSides(clean)
    // Continue past stun. A side-specific practice heal would make the
    // same hit cost different health after swapping slots.
    const late=await capture('parry',impact+1,'u',36)
    assert.equal(late.trace[impact].event,1)
    assert.ok(late.trace[impact].cpu.hp<1000)
    assert.equal(late.trace[impact+1].cpu.previous,1)
    await allSides(late)
    const tech=await capture('tech',3,'uj')
    assert.equal(tech.trace[2].event,10)
    assert.equal(tech.trace[3].event,11)
    assert.equal(tech.trace[3].cpu.previous,48)
    await allSides(tech)

    const mix=await capture('mix',0,'u',12,1)
    assert.match(await label(),/MIX 1/)
    await replay(mix,false,false)
    const repeat=await capture('mix',0,'u',12,1)
    assert.deepEqual(repeat,mix)
    const alternative=await capture('mix',0,'u',12,2)
    assert.notEqual(alternative.trace[0].cpu.previous,mix.trace[0].cpu.previous)
    await replay(alternative,false,false)

    assert.equal((await capture('stand',0,'')).trace[0].cpu.previous,0)
    const crouch=(await capture('crouch',0,'')).trace[0].cpu
    assert.equal(crouch.crouch,1)
    assert.equal(crouch.parry_route,0)
    assert.equal((await capture('jump',2,'')).trace[2].cpu.pre_jump,3)
    assert.ok((await capture('guard',0,'u')).trace.some(g=>g.event===2))
    assert.ok((await capture('low',0,'sj')).trace.some(g=>g.event===2))
    const quick=await capture('quick',0,'uj',55)
    assert.ok(quick.trace.some(g=>g.event===13&&g.cpu.quick===2))
    await allSides(quick)

    // Manual dummy recording routes P1 controls to track two. Mixed SOCD,
    // six held attacks and the interruption flag must survive a full replay.
    await setup('manual')
    await click('record')
    const start=await read()
    await pad([15])
    for(const k of 'asuiojkl')await page.keyboard.down(k)
    const first=await step()
    assert.equal(first.p.previous,0)
    assert.equal(first.cpu.previous,30768|8)
    await pad([])
    const second=await step()
    assert.equal(second.cpu.pressed,1)
    await click('controls')
    await click('done')
    const third=await step()
    assert.ok(third.cpu.released&16)
    for(const k of 'asuiojkl')await page.keyboard.up(k)
    await click('record')
    await replay({start,trace:[first,second,third]},false,false)
    await click('script')
    await page.getByText('Fight clip',{exact:true}).click()
    await press('Space')
    const fight=await run(3)
    assert.equal(fight[0].p.previous,4)
    assert.equal(fight[0].cpu.previous,first.cpu.previous)

    // A release between explicit steps cannot complete the dummy's motion
    // when returning to real time. Replay needs the recorded resync marker.
    await click('record')
    const motion={start:await read(),trace:[]}
    await page.keyboard.down('u')
    motion.trace.push(await step())
    await page.keyboard.down('s')
    motion.trace.push(await step())
    await page.keyboard.down('a')
    motion.trace.push(await step())
    await page.keyboard.up('s')
    motion.trace.push(await step())
    assert.ok(motion.trace.at(-1).cpu.quarter>0)
    await page.keyboard.up('u')
    await click('run')
    motion.trace.push(...await run(1))
    assert.equal(motion.trace.at(-1).cpu.quarter,0)
    await click('record')
    await page.keyboard.up('a')
    await replay(motion,false,false)

    await setup('stand',0,1,100)
    await click('record')
    const full=await read()
    assert.equal(full.p.meter,100)
    assert.equal(full.cpu.meter,100)
    const one=await step()
    await click('record')
    await setup('stand')
    assert.equal((await read()).p.meter,0)
    await replay({start:full,trace:[one]},false,false)
    await click('reset')
    assert.equal((await read()).p.meter,0,'replay changed the next reset')
    await click('record')
    await page.keyboard.down('u')
    await pad([13])
    await step()
    await click('reset')
    const reset=await read()
    assert.equal(reset.sim_tick,0)
    for(const f of [reset.p,reset.cpu])for(const field of ['previous','buffer','history_0','quarter','charge','meter'])
      assert.equal(f[field],0,field+' survived reset')
    const fresh=await step()
    assert.equal(fresh.p.previous,0)
    assert.equal(fresh.p.meter,0)
    await page.keyboard.up('u')
    await pad([])
    await press('g')
    assert.equal((await step()).cpu.previous,256,'ordinary Practice guard')
    await press('g')
    assert.equal((await step()).p.meter,100,'ordinary Practice refill')
    await click('script')
    for(const [width,height] of [[1280,832],[1024,768],[960,540],[768,850],[2560,1080]]) {
      await page.setViewportSize({width,height})
      assert.ok(await page.evaluate(()=>['main','#lab','#tape','.tapePanel','.tapeOptions'].every(selector=>{
        const node=document.querySelector(selector),r=node.getBoundingClientRect()
        return r.y>=-1 && r.bottom<=innerHeight+1 && node.scrollWidth<=node.clientWidth+1
      })),width+'×'+height+' recorder overflow')
    }
    await press('Escape')
    await page.locator('#kits').getByText('Sluice',{exact:true}).click()
    assert.equal(await page.isEnabled('#replay'),false,'recording crossed into another fighter pair')
    const pair=await capture('low',0,'sk',20)
    assert.ok(pair.trace.some(g=>g.event===2),'Sluice vs Wick low guard')
    await allSides(pair)
    // Equal IDs must carry the odd separation pixel with the same
    // actor even if both positions and seat order have been exchanged.
    await click('fighters')
    await click('overlay [aria-label="Previous P1"]')
    for(let i=0;i<2;i++)await click('overlay [aria-label="Previous P2"]')
    await page.getByText('Reset with pair',{exact:true}).click()
    await setup('stand')
    await click('record')
    const mirrorStart=await read()
    assert.equal(mirrorStart.p.id,1)
    assert.equal(mirrorStart.cpu.id,1)
    await click('run')
    await page.keyboard.down('d')
    const mirrorTrace=await run(18)
    await page.keyboard.up('d')
    await click('record')
    assert.ok(mirrorTrace.at(-1).p.x>mirrorStart.p.x)
    await allSides({start:mirrorStart,trace:mirrorTrace})
    await page.locator('#kits').getByText('Sample gap',{exact:true}).click()
    assert.equal(await page.isEnabled('#replay'),false,'stale recording available in another matchup')
    await press('Escape')
    await page.getByText('Title',{exact:true}).click()
    await press('Enter')
    assert.equal((await run(2)).at(-1).practice,0)
    assert.deepEqual(errors,[])
    console.log('Offline Practice recorder passed. Parry on tick '+impact+', late tap on '+(impact+1)+', tech on 3, both slots and facings. Mixed seed, wakeup, six buttons, reset, replay and Arcade verified. Simulated inputs.')
  } finally {
    await browser.close()
  }
}
verify().catch(e=>{console.error(e);process.exitCode=1})
