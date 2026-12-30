// Real selection, guide and recorder UI against the embedded WASM. Inputs are
// automated. Test-only instrumentation controls time and reads the current state.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {readFileSync,mkdirSync}=require('node:fs')
const {resolve}=require('node:path')
async function test(){
  const out='.tools/batch-193/live'
  mkdirSync(out,{recursive:true})
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:832}})
    const errors=[]
    page.on('pageerror',error=>{console.error(error);errors.push(error)})
    const html=readFileSync(resolve(__dirname,'../Bloodsport.html'),'utf8')
      .replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',`
        window.run=n=>{
          while(n--)tick()
          draw()
          return {choices:[match.p.art,match.cpu.art],meters:[match.p.meter,match.cpu.meter],
            record:payload.records[match.p.record]?.id,shot:match.p.shot,freeze:match.freeze,
            hit:match.p.result,changes:match.cpu.stun_gauge}
        }
        window.resetTitle=()=>begin(0)
        window.hideNames=()=>{names.fill('')}
      </script>`)
    await page.setContent(html)
    await page.waitForFunction(()=>!!window.run,null,{polling:40,timeout:5000})
    const run=(n=0)=>page.evaluate(n=>window.run(n),n)
    const key=k=>page.keyboard.press(k)
    const click=id=>page.locator('#'+id).click()
    const capture=async id=>{
      await click('inspect')
      await page.locator('#game').screenshot({path:out+'/'+id+'.png'})
      await click('inspect')
    }
    const motion=async keys=>{let g;for(const chord of keys){for(const k of chord)await key(k);g=await run(1)}return g}
    await key('b')
    await key('i')
    await page.click('[aria-label="Next P2 art"]')
    await page.screenshot({path:'.tools/batch-193/selection.png'})
    await key('Enter')
    assert.deepEqual((await run()).choices,[1,1])
    await key('m')
    const guide=()=>page.locator('#overlay').innerText()
    assert.match(await guide(),/Sun wheel/i)
    assert.doesNotMatch(await guide(),/Solar flare/i)
    assert.match(await guide(),/two punches/i)
    await page.getByText('P2 moves',{exact:true}).click()
    assert.match(await guide(),/Dusk arc/i)
    await key('m')
    for(const mode of ['start','versus']) {
      await click(mode)
      assert.deepEqual((await run(3)).choices,[1,1])
      await page.evaluate(()=>window.resetTitle())
    }
    await click('drill')
    assert.deepEqual((await run()).meters,[160,0])
    await key('Tab')
    assert.deepEqual((await run()).meters,[176,0])
    await key('Tab')
    await page.locator('#kits').getByText('Wick',{exact:true}).click()
    assert.deepEqual((await run()).choices,[0,0])
    await page.locator('#kits button').first().click()
    assert.deepEqual((await run()).choices,[1,1])
    await click('script')
    await page.selectOption('#fill','100')
    await page.getByText('Apply & reset',{exact:true}).click()
    await click('record')
    assert.deepEqual((await run()).meters,[160,176])
    await page.evaluate(()=>window.hideNames())
    const ex=await motion(['s','d','ui'])
    assert.equal(ex.record,'jin.ex_wave')
    assert.deepEqual(ex.meters,[120,176])
    await run(8)
    await capture('C4')
    await run(5)
    await capture('A8')
    assert.match(await page.textContent('#dummyView .intervals'),/HP.*stun/)
    await click('record')
    await click('replay')
    const restored=await run(16)
    assert.equal(restored.meters[0],120)
    assert.ok(restored.changes>0)
    await key('r')
    const art=await motion(['s','d','s','d','j'])
    assert.equal(art.record,'jin.sun_wheel')
    assert.deepEqual(art.meters,[80,176])
    assert.equal(art.freeze,12)
    await capture('M2')
    for(let n=0;n<40;n++)if((await run(1)).hit){await capture('B9');break}
    assert.ok((await run()).changes>0)
    await key('Tab')
    await click('script')
    await page.selectOption('#fill','100')
    await page.getByText('Apply & reset',{exact:true}).click()
    const other=await motion(['s','d','s','d','j'])
    assert.equal(other.record,'rei.dusk_arc')
    assert.deepEqual(other.meters,[88,160])
    await run(21)
    await capture('W1')
    assert.deepEqual(errors,[])
    console.log('Both alternate arts, guide filtering, stock caps, swaps, EX recording and frame captures passed')
  } finally {await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
