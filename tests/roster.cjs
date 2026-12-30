// Open the shipped file without a web server, then step the same host at
// controlled presentation times. No network, controller or audio required.
const {chromium}=require('playwright')
const {readFileSync,mkdirSync}=require('node:fs')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict')
async function verify() {
  mkdirSync('.tools/batch-246',{recursive:true})
  const file=resolve(process.argv[2]||'Bloodsport.html')
  const html=readFileSync(file,'utf8')
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({viewport:{width:1280,height:832},offline:true})
    const errors=[]
    page.on('pageerror',e=>{errors.push(e);console.error(e)})
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await page.goto(pathToFileURL(file).href)
    await page.waitForSelector('#tape #record',{state:'attached',timeout:6000})
    await page.click('#fighters')
    await page.waitForSelector('.pair')
    await page.keyboard.press('Escape')
    await page.click('#versus')
    await page.waitForSelector('#pause:visible')
    await page.keyboard.press('Escape')
    await page.getByText('Title',{exact:true}).click()
    await page.goto('about:blank')
    await page.setContent(html.replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',`
        window.report=(n=0)=>{
          while(n--)tick()
          draw()
          return {ids:[match.p,match.cpu].map(f=>payload.roster[f.id].id),
            mode,localVersus,sim:match.sim_tick,record:payload.records[match.p.record]?.id,
            damage:match.p.damage,otherDamage:match.cpu.damage,roster:playable.map(i=>payload.roster[i].id)}
        }
        window.titlePage=()=>begin(0)
        window.simPad=(port,index)=>{
          const pads=[0,1].map(i=>({connected:true,id:'virtual-'+i,mapping:'standard',axes:[0,0],
            buttons:Array.from({length:16},(_,k)=>({pressed:i===port && k===index}))}))
          Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>pads})
          pollPad()
          for(const button of pads[port].buttons)button.pressed=false
          pollPad()
        }
      </script>`))
    await page.waitForFunction(()=>!!window.report,null,{polling:30,timeout:6000})
    const report=(n=0)=>page.evaluate(n=>window.report(n),n)
    const key=code=>page.keyboard.press(code)
    const {roster}=await report()
    const pick=async(a,b)=>{
      const {ids}=await report()
      await page.click('#fighters')
      for(const [i,id] of [a,b].entries()) {
        assert.ok(roster.includes(id))
        const count=(roster.indexOf(id)-roster.indexOf(ids[i])+roster.length)%roster.length
        for(let j=0;j<count;j++)await page.click('[aria-label="Next P'+(i+1)+'"]')
      }
      if(!process.argv[2] && a==='sluice' && b==='wick')await page.screenshot({path:'.tools/batch-246/choose.png'})
      await page.getByText('Confirm',{exact:true}).click()
      assert.deepEqual((await report()).ids,[a,b])
    }
    for(const [a,b] of [['sluice','wick'],['wick','sluice'],['jin','wick'],['rei','rei']]) {
      await pick(a,b)
      await key('m')
      await page.getByText('P2 moves',{exact:true}).click()
      assert.ok((await page.textContent('#overlay h1')).startsWith(b.toUpperCase()))
      await key('m')
      for(const action of ['versus','start','drill']){
        await page.click('#'+action)
        const status=await report(2)
        assert.deepEqual(status.ids,[a,b])
        assert.equal(status.sim,2)
        assert.equal(status.mode,action==='drill'?2:1)
        assert.equal(status.localVersus,action==='versus')
        await page.evaluate(()=>window.titlePage())
      }
    }
    await key('b')
    await key('ArrowRight')
    await key('ArrowDown')
    await key('ArrowRight')
    await key('Enter')
    assert.deepEqual((await report()).ids,['sluice','sluice'])
    for(const pair of [[0,8],[0,14],[1,15],[0,9]])await page.evaluate(args=>window.simPad(...args),pair)
    assert.deepEqual((await report()).ids,['rei','wick'])
    if(process.argv[2]) {
      await pick('rill','wick')
      await page.click('#drill')
      await key('s');await key('k')
      const result=await report(7)
      assert.equal(result.record,'rill.heel_brake')
      assert.equal(result.damage,71)
      await page.evaluate(()=>window.titlePage())
      await pick('wick','rill')
      await page.click('#versus')
      assert.deepEqual((await report(3)).ids,['wick','rill'])
      await page.keyboard.down('d')
      await report(32)
      await page.keyboard.up('d')
      await key('Numpad2');await key('Numpad5')
      assert.equal((await report(7)).otherDamage,71)
    }
    assert.deepEqual(errors,[])
    console.log('Offline file launch, independent seats, both guides, mirrors, Arcade, Local VS, Practice and keyboard selection passed for',roster)
  } finally {await browser.close()}
}
verify().catch(e=>{console.error(e);process.exitCode=1})
