// Run after ./build.sh. Use the packaged browser host and its WASM with
// controlled presentation times. All controller reports here are simulated.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {chromium}=require('playwright')
const skip=require('../data/examples.json').moves.find(m=>m.id==='sample.skip')

async function verify() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({viewport:{width:1280,height:832}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e))
    const html=readFileSync(resolve(__dirname,'../Bloodsport.html'),'utf8')
      .replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',`
        window.recordId=id=>payload.records[id]?.id
        let clock=0
        Object.defineProperty(navigator,'getGamepads',{value:()=>window.pads||[]})
        window.framesForward=n=>{
          while(n--)loop(clock+=1000/60+.001)
          return state()
        }
      </script>`)
    await page.route('https://offline.test/**',route=>route.fulfill({contentType:'text/html',body:html}))
    await page.goto('https://offline.test/')
    await page.waitForFunction(()=>!!window.framesForward,null,{polling:30,timeout:5000})
    const frame=(n=0)=>page.evaluate(n=>window.framesForward(n),n)
    const keys=page.keyboard
    const press=k=>keys.press(k)
    const click=id=>page.locator('#'+id).click()
    const kit=name=>page.locator('#kits').getByText(name,{exact:true}).click()
    const read=selector=>page.locator(selector).textContent()
    const pad=buttons=>page.evaluate(pressed=>{
      window.pads=[{connected:true,id:'simulated',mapping:'standard',axes:[0,0],
        buttons:Array.from({length:16},(_,i)=>({pressed:pressed.includes(i)}))}]
    },buttons)
    const step=async(n=1)=>{
      const before=await frame()
      for(let i=0;i<n;i++)await press('.')
      const g=await frame(3)
      assert.equal(g.sim_tick,before.sim_tick+n)
      assert.equal(await read('#simTick'),'Tick '+g.sim_tick)
      return g
    }
    await click('drill')
    await click('inspect')
    assert.equal(await page.isVisible('#lab'),false)
    await press('Escape')
    await click('overlay .choices button:nth-child(2)')
    assert.equal((await frame(3)).sim_tick,1)
    assert.equal(await page.isVisible('#lab'),true)
    await press('r')
    assert.equal((await frame(3)).sim_tick,0)

    // One-based action frames come from half-open record phases.
    await kit('Sample gap')
    await press('m')
    assert.match(await read('#overlay'),/Skip5MPS1–5 A6–7 G8–10 A11–12 R13–2324/)
    await press('m')
    await press('i')
    const active=skip.phases.filter(p=>p.kind==='active')
    const free=skip.phases.at(-1).to+1
    const canvas=()=>page.locator('#game').evaluate(c=>c.toDataURL())
    for(let action=1;action<free;action++) {
      const g=await step()
      const phase=skip.phases.find(p=>p.from<action&&action<=p.to)
      assert.equal(g.p.action_ticks,action)
      assert.equal(g.p.age,action)
      assert.equal(await read('#playerView .phase'),phase.kind.toUpperCase()+' F'+action)
      assert.match(await read('#playerView .intervals'),/S1–5 A6–7 G8–10 A11–12 R13–23Free 24/)
      if(phase.kind==='gap')assert.equal(g.p.run,0)
      if(active.some(p=>p.from+1===action)) {
        assert.equal(g.p.run,phase.hitIndex)
        assert.equal(g.p.stop,skip.outcomes.hitstop)
        assert.match(await read('#playerView .cancels'),phase.hitIndex===2?/Pin/:/—/)
        const before=await canvas()
        await click('boxes')
        assert.ok(await canvas()!==before,'boxes must change the rendered frame')
        await click('boxes')
        assert.ok(await canvas()===before,'restoring boxes must restore the same frame')
        assert.deepEqual(await frame(),g,'collision overlay mutated the live match')
        for(let remaining=g.p.stop-1;remaining>=0;remaining--) {
          const stopped=await step()
          assert.equal(stopped.p.action_ticks,action)
          assert.equal(stopped.p.stop,remaining)
          assert.equal(stopped.cpu.action_ticks,g.cpu.action_ticks)
        }
      }
    }
    await keys.down('a')
    const freeTick=await step()
    assert.equal(freeTick.p.action_ticks,free)
    assert.equal(freeTick.p.attack,0)
    assert.equal(freeTick.p.guard,1)
    assert.equal(freeTick.sim_tick,free+active.length*skip.outcomes.hitstop)
    await keys.up('a')

    // Kit commands and contact-dependent cancels feed the same inspector.
    await kit('Sluice')
    await press('s');await press('k')
    await step(7)
    assert.equal(await read('#playerView .moveName'),'Heel Brake')
    assert.match(await read('#playerView .cancels'),/Spillway/)
    await press('g')
    await press('s');await press('k')
    const latest='#dummyView .labHistory span:last-child'
    assert.equal((await step()).cpu.previous,256)
    assert.match(await read(latest),/^◂G\n/)
    assert.equal(await page.getAttribute(latest,'title'),'Facing left · Dummy guard')
    assert.equal((await step(6)).cpu.previous,264)
    assert.match(await read(latest),/^◂↓G\n/)
    assert.equal(await page.getAttribute(latest,'title'),'Facing left · Down + Dummy guard')
    assert.match(await read('#playerView .cancels'),/—/)
    await press('g')

    // Hold LP through down, down-forward, forward. A deliberate release
    // step completes Spillway. An unsampled release on Resume must not.
    for(const controller of [false,true])for(const finish of ['resume','repress','step']) {
      await press('r')
      if(controller)await pad([2,13])
      else {await keys.down('u');await keys.down('s')}
      assert.equal((await step()).p.previous,24)
      if(controller)await pad([2,13,15])
      else await keys.down('d')
      assert.equal((await step()).p.previous,26)
      if(controller)await pad([2,15])
      else await keys.up('s')
      assert.equal((await step()).p.previous,18)
      if(controller)await pad([15])
      else await keys.up('u')
      if(finish==='repress') {
        await frame(1) // Poll the release without sampling it in Blood.
        if(controller)await pad([2,15])
        else await keys.down('u')
      }
      if(finish==='step')await step()
      else {await press('Enter');await frame(1)}
      const {p}=await frame()
      assert.equal(p.previous,2)
      assert.equal(p.released,16)
      assert.equal(await page.evaluate(id=>window.recordId(id),p.record),finish==='step'?'sluice.spillway':undefined,(controller?'pad ':'keyboard ')+finish)
      if(controller)await pad([])
      else {await keys.up('d');if(finish==='repress')await keys.up('u')}
      if(finish!=='step')await click('run')
    }
    await kit('Wick')
    await press('s');await step()
    await press('s');await press('d');await step()
    await press('d');await press('k');await step()
    assert.equal(await read('#playerView .moveName'),'Matchstep')

    await kit('Selected pair')
    await press('g')
    await keys.down('a')
    await keys.down('s')
    for(const k of 'uiojkl')await keys.down(k)
    await pad([15])
    let g=await step()
    assert.equal(g.p.previous,30768|8)
    assert.equal(g.cpu.previous,256)
    assert.equal(await read('#playerView .labHistory span:last-child'),'▸↓\nLMH\nLMH')
    assert.equal(await read('#dummyView .labHistory span:last-child'),'◂G\n···\n···')
    await press('Enter')
    g=await frame(1)
    assert.equal(g.p.pressed,0)
    assert.equal(g.p.previous,30768|8)
    await pad([])
    g=await frame(1)
    assert.equal(g.p.pressed,1,'resume must preserve held opposites until one is released')
    await click('run')
    await pad([2])
    await click('reset')
    await click('step')
    assert.equal((await frame(3)).p.previous,0)
    for(const k of 'asuiojkl')await keys.up(k)
    await pad([])
    await frame(1)
    await keys.down('Space')
    await pad([3])
    await press('Enter')
    assert.equal((await frame(1)).p.previous,0,'unstepped inputs must not leak on resume')
    await keys.up('Space')
    await pad([])
    await frame(1)
    await press('Space')
    assert.equal((await frame(1)).p.pre_jump,3)
    await press('g')

    // Global super flash also consumes input samples and only input ticks.
    for(const k of 'sdsdu'){await press(k);g=await step()}
    assert.ok(g.freeze>0)
    await press('o')
    const frozen=await step()
    assert.equal(frozen.freeze,g.freeze-1)
    assert.equal(frozen.p.action_ticks,g.p.action_ticks)
    assert.equal(frozen.p.previous,4096)
    assert.equal(await read('#freeze'),'Freeze '+frozen.freeze)
    await step(9)
    for(const side of ['playerView','dummyView']) {
      assert.equal(await page.locator('#'+side+' .labHistory [title]').count(),9)
    }
    for(const [width,height] of [[1536,864],[1024,768],[960,540],[768,850]]) {
      await page.setViewportSize({width,height})
      assert.ok(await page.evaluate(()=>['main','#lab','#playerView','#dummyView'].every(selector=>{
        const node=document.querySelector(selector),r=node.getBoundingClientRect()
        return r.y>=-1 && r.bottom<=innerHeight+1 && node.scrollWidth<=node.clientWidth+1
      })),width+'×'+height+' inspector overflow')
    }
    await press('p')
    await page.getByText('Title',{exact:true}).click()
    await press('Enter')
    assert.equal(await page.isVisible('#lab'),false)
    assert.equal((await frame(2)).sim_tick,2)
    assert.deepEqual(errors,[])
    console.log('Practice step, hitstop, freeze, gap, first free frame, boxes, kits, cancels, both histories, mixed-input resume/reset and layout passed')
  } finally { await browser.close() }
}
verify().catch(e=>{console.error(e);process.exitCode=1})
