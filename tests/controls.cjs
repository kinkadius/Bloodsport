// Playwright keyboard and synthetic Gamepad API reports, no hardware required.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {resolve} = require('node:path')
const {chromium} = require('playwright')

async function verify() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,args:['--disable-gpu']})
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e))
    // Run the shipped host in a controlled frame loop. Expose state only to this test.
    const html = readFileSync(resolve(__dirname,'../Bloodsport.html'),'utf8')
    const instrumented=html.replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',`
        let now=0
        Object.defineProperty(navigator,'getGamepads',{value:()=>window.pads || []})
        window.frame = (n=1) => {
          while(n--)loop(now+=1000/60+.001)
          return {g:state(),mode,overlay}
        }
        window.reset = (id=0)=>{seats=[id,1-id];begin(2)}
        window.versus = ()=>{pairs.length=0;begin(1,true)}
        // Capture the actual cleaned pairs handed to Blood, including
        // resync flags which are intentionally absent from held history.
        const pairs=[]
        const readPlayer=samplePlayer
        samplePlayer=i=>{
          const value=readPlayer(i)
          if(localVersus) {
            if(i===0)pairs.push([])
            pairs.at(-1).push(value)
          }
          return value
        }
        window.playback=()=>{
          const live=state()
          const recording=JSON.parse(JSON.stringify(pairs))
          wasm.bs_pair(ptr,...seats,1,0)
          for(const pair of recording)wasm.bs_step2(ptr,...pair)
          return {live,replay:state(),recording}
        }
      </script>`)
    // A stable origin lets the test assert reload persistence. No network.
    await page.route('https://offline.test/**', route=>route.fulfill({contentType:'text/html',body:instrumented}))
    await page.goto('https://offline.test/')
    await page.waitForFunction(()=>window.frame!==undefined,null,{polling:50,timeout:5000})
    const frame = (n=1)=>page.evaluate(n=>window.frame(n),n)
    const reset = (id=0)=>page.evaluate(id=>window.reset(id),id)
    const keys=page.keyboard
    const report=(mapping, pressed=[], axes=[0,0],id=mapping||'raw')=>({
      index:0,id,connected:true,mapping,axes,
      buttons:Array.from({length:18},(_,i)=>({pressed:pressed.includes(i)}))
    })
    const devices=(...reports)=>page.evaluate(pads=>{
      window.pads=pads
      return window.frame()
    },reports)
    const pad=(mapping,...args)=>mapping===null?devices():devices(report(mapping,...args))
    await keys.press('w')
    assert.equal((await frame()).mode,0)
    await reset()
    for(const key of ['w','ShiftLeft','ShiftRight']) {
      await keys.press(key)
      assert.equal((await frame()).g.p.previous,0)
    }
    for(const key of ['Space','ArrowUp']) {
      await reset()
      await keys.press(key)
      const {g}=await frame()
      assert.equal(g.p.previous,4)
      assert.equal(g.p.pre_jump,3)
      assert.equal(g.p.y,0)
      assert.equal((await frame(3)).g.p.y,20)
      assert.equal(g.p.guard,0)
    }
    for(const crossed of [false,true]){
      await reset()
      if(crossed){
        await keys.down('d')
        await keys.press('Space')
        await frame()
        await keys.up('d')
        await frame(47)
      }
      const back=crossed?'d':'a'
      await keys.down(back)
      let {g}=await frame()
      assert.equal(g.p.dir,crossed?-1:1)
      assert.equal(g.p.guard,1)
      assert.equal(g.p.crouch,0)
      await keys.down('s')
      g=(await frame()).g
      assert.equal(g.p.guard,1)
      assert.equal(g.p.crouch,1)
      await keys.up(back)
      assert.equal((await frame()).g.p.guard,0)
      await keys.up('s')
    }
    await keys.press('g')
    assert.equal((await frame()).g.cpu.previous,256)
    await keys.press('p')
    await page.getByText('Title',{exact:true}).click()
    assert.equal((await pad('standard',[9])).mode,1)
    assert.equal((await pad('standard',[9])).overlay,'')
    await pad('standard')
    assert.equal((await pad('standard',[9])).overlay,'pause')
    await pad('standard')
    assert.equal((await pad('standard',[9])).overlay,'')
    await pad('standard')
    for(const [mapping,buttons] of [['standard',[2,3,5,0,1,7]],['',[0,1,2,3,4,5]]]){
      await reset()
      const standard=mapping==='standard'
      const low=await pad(mapping,standard?[13,14]:[],standard?[0,0]:[-1,1])
      assert.equal(low.g.p.previous,9)
      assert.equal(low.g.p.guard,1)
      assert.equal(low.g.p.crouch,1)
      assert.equal((await pad(mapping,[],[.4,-.4])).g.p.previous,0)
      assert.equal((await pad(mapping,standard?[12]:[],standard?[0,0]:[0,-1])).g.p.pre_jump,3)
      // Down-back, neutral, up is a quick down-to-up super jump.
      const takeoff=(await frame(3)).g.p
      assert.equal(takeoff.jump_kind,2)
      assert.equal(takeoff.y,22)
      await pad(mapping)
      await reset()
      await pad(mapping,[12])
      assert.equal((await frame(3)).g.p.y,20)
      for(const [i,button] of buttons.entries()){
        await pad(mapping)
        await reset()
        assert.equal((await pad(mapping,[button])).g.p.previous,[16,2048,4096,32,8192,16384][i])
      }
      await pad(mapping)
      await reset()
      for(const b of [4,6,10,11,16,17]) {
        if(!buttons.includes(b))assert.equal((await pad(mapping,[b])).g.p.previous,0)
      }
      const all=await pad(mapping,buttons)
      assert.equal(all.g.p.previous,30768)
      assert.equal((await pad(mapping,buttons)).g.p.pressed,0)
      assert.equal((await pad(mapping,buttons.slice(1))).g.p.released,16)
      await pad(mapping)
      await reset()
      const chord=await pad(mapping,[buttons[0],buttons[3]])
      assert.equal(chord.g.p.throw_ttl,7)
      assert.equal((await pad(null)).g.p.previous,0)
    }
    // Mixed sources, same-device opposites and releasing a surviving key.
    await reset()
    await keys.down('a')
    await keys.down('s')
    for(const key of 'uiojkl')await keys.down(key)
    let p=(await pad('standard',[15])).g.p
    assert.equal(p.previous,30768|8)
    assert.equal(p.history_0,p.previous)
    assert.equal(p.guard,0)
    assert.equal((await pad('standard',[15,12])).g.p.previous,30768)
    await keys.up('a')
    p=(await pad('standard',[15])).g.p
    assert.equal(p.pressed,10)
    assert.equal(p.previous,30768|10)
    await keys.up('s')
    for(const key of 'uiojkl')await keys.up(key)
    p=(await pad('standard',[14],[1,0])).g.p
    assert.equal(p.previous,0)
    assert.equal(p.released,30768|10)
    await pad(null)
    // Walk in together, then tap P2 forward exactly on P1 jab contact.
    async function closeRange(){
      await page.evaluate(()=>window.versus())
      await keys.down('d')
      await keys.down('Numpad1')
      await frame(30)
      await keys.up('d')
      await keys.up('Numpad1')
      const {g}=await frame(2)
      assert.ok(g.cpu.x-g.p.x<=165)
    }
    await closeRange()
    await keys.press('u')
    await frame(4)
    await keys.press('Numpad1')
    const parry=(await frame()).g
    assert.equal(parry.event,8)
    assert.equal(parry.cpu.hp,1000)
    assert.equal(parry.p.stop,20)
    assert.equal(parry.cpu.stop,16)
    await frame(17)
    const defended=await page.evaluate(()=>window.playback())
    assert.deepEqual(defended.live,defended.replay)
    for(const escape of [true,false]){
      await closeRange()
      await keys.down('u')
      await keys.down('j')
      await frame()
      await keys.up('j')
      await keys.up('u')
      assert.equal((await frame(2)).g.event,10)
      if(escape){
        await keys.press('Numpad7')
        await keys.press('Numpad4')
        assert.equal((await frame()).g.event,11)
      }else{
        assert.equal((await frame(6)).g.event,12)
        await frame(16)
        await keys.press('Numpad2')
        assert.equal((await frame()).g.event,13)
        assert.equal((await frame(14)).g.cpu.wake,1)
      }
      const trial=await page.evaluate(()=>window.playback())
      assert.deepEqual(trial.live,trial.replay)
    }
    await page.evaluate(()=>window.versus())
    const standard=(...buttons)=>report('standard',buttons)
    const stick=(...buttons)=>report('',buttons)
    let g=(await devices(standard(2,14),stick(5,15))).g
    assert.equal(g.p.previous,17)
    assert.equal(g.cpu.previous,16386)
    await devices(standard(),stick())
    assert.equal((await devices(standard(9),stick())).overlay,'pause')
    await devices(standard(5),stick(2))
    await devices(standard(),stick(2))
    const resumed=await devices(standard(9),stick(2))
    assert.equal(resumed.overlay,'')
    assert.equal(resumed.mode,1)
    assert.equal(resumed.g.cpu.previous,0,'menu attack leaked into play')
    await devices(standard(),stick())
    await keys.press('Numpad7')
    await keys.press('o')
    g=(await frame()).g
    assert.equal(g.cpu.previous,16)
    assert.equal(g.p.previous,4096)
    const click=id=>page.locator('#'+id).click()
    const select=(id,value)=>page.selectOption('#'+id,{value})
    const bind=(name,slot='primary')=>page.getByRole('button',{name:name+' '+slot,exact:true}).click()
    const done=async()=>{
      await click('done')
      await page.waitForFunction(()=>!document.getElementById('bindings').open,null,{polling:30})
    }
    await click('controls')
    await page.screenshot({path:resolve(__dirname,'../.tools/controls.png')})
    const stopped=(await frame()).g.sim_tick
    await bind('Jump')
    await keys.press('q')
    await bind('LP')
    await keys.press('i') // swap with MP
    await select('player','1')
    await bind('HK')
    await keys.press('q') // cross-player conflict
    assert.match(await page.innerText('#bindingHelp'),/bound to P1/)
    await bind('HK')
    await keys.press('z')
    await select('device','fightstick')
    await bind('Down')
    await devices(standard(),stick(11))
    await devices(standard(),stick())
    await bind('HP')
    await devices(standard(),stick(6))
    await devices(standard(),stick())
    await select('player','0')
    await select('device','gamepad')
    await bind('MK')
    await devices(standard(4),stick())
    await devices(standard(),stick())
    await bind('Right')
    await devices(report('standard',[],[0,0,1]),stick())
    await devices(standard(),stick())
    assert.equal((await frame()).g.sim_tick,stopped)
    await done()
    await page.reload()
    await page.waitForFunction(()=>window.frame!==undefined,null,{polling:50})
    await click('versus')
    await keys.press('q')
    await keys.press('i')
    await keys.press('z')
    g=(await devices(report('standard',[4],[0,0,1]),stick(6,11))).g
    assert.equal(g.p.previous,4|16|8192|2)
    assert.equal(g.cpu.previous,16384|4096|8)
    g=(await devices(report('standard',[4,1],[0,0,1],'other'),stick())).g
    assert.equal(g.p.previous,8192,'new pad must use defaults')
    await devices()
    await keys.press('Space')
    await keys.press('u')
    g=(await frame()).g
    assert.equal(g.p.previous,2048)
    await keys.press('c')
    await select('device','fightstick')
    await devices(standard(),stick())
    assert.equal(await page.inputValue('#device'),'gamepad')
    await select('port','1')
    assert.equal(await page.inputValue('#device'),'fightstick')
    await done()
    g=(await devices(standard(1),stick(2))).g
    assert.equal(g.p.previous,4096)
    assert.equal(g.cpu.previous,8192)
    await devices(standard(),stick())
    await keys.down('a')
    await keys.down('s')
    await devices(standard(2,3,5,0,1,7),stick(0,1,2,3,4,5,15))
    await keys.up('a')
    await keys.up('s')
    await devices(standard(),stick())
    const {live,replay,recording}=await page.evaluate(()=>window.playback())
    assert.ok(recording.some(([a,b])=>a===(30768|8)&&b===30768))
    assert.ok(recording.some(([a,b])=>(a&1024)&&(b&1024)))
    assert.deepEqual(replay,live)
    // Verify browser storage on the real standalone file as well.
    await page.goto(require('node:url').pathToFileURL(resolve(__dirname,'../Bloodsport.html')).href)
    await click('controls')
    await bind('Jump')
    await keys.press('q')
    assert.match(await page.innerText('#saveState'),/Saved/)
    await bind('Start')
    await keys.press('t')
    await bind('Pause')
    await keys.press('b')
    await bind('Pause','alternate')
    await click('clearBind')
    await done()
    await page.reload()
    await page.waitForSelector('#hints kbd')
    assert.match(await page.innerText('#hints'),/Q\s*JUMP/i)
    await keys.press('Enter')
    assert.equal(await page.isVisible('#versus'),true)
    await keys.press('t')
    assert.equal(await page.isVisible('#versus'),false)
    await keys.press('Escape')
    await keys.press('p')
    assert.equal(await page.isVisible('#overlay'),false)
    await keys.press('b')
    assert.equal(await page.isVisible('#overlay'),true)
    await click('controls')
    await click('restore')
    await done()
    assert.match(await page.innerText('#hints'),/SPACE\s*JUMP/i)
    assert.deepEqual(errors,[])
    console.log('Keyboard, both facings, dummy, synthetic pads/sticks, six-button chords, mixed SOCD, Local VS, pause, saved profiles and hot-plug passed')
  } finally { await browser.close() }
}
verify().catch(e=>{ console.error(e); process.exitCode=1 })
