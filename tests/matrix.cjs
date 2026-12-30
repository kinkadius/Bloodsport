// A player records P2 via Drive dummy, then plays P1 against Fight clip.
// Simulated keyboard transitions enter through the normal input bindings.
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')
const assert=require('node:assert/strict')
const {chromium}=require('playwright')

function playTrack(track) {
  const held=new Set()
  const frames=[snapshots.save()]
  for(const mask of track) {
    for(let i=0;i<10;i++) {
      const code=defaults(0,'keyboard')[i][0]
      const down=!!(mask&actionBits[i])
      if(down===held.has(code))continue
      window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code}))
      if(down)held.add(code)
      else held.delete(code)
    }
    tick()
    frames.push(snapshots.save())
  }
  for(const code of held)window.dispatchEvent(new KeyboardEvent('keyup',{code}))
  draw()
  return frames
}

async function verify() {
  const {practiceTakes}=await import('./matrix.mjs')
  const {runReplay,firstDivergence}=await import('../tools/replay.mjs')
  const html=readFileSync(resolve(__dirname,'../Bloodsport.html'),'utf8')
  const {payload}=await import('./packaged.mjs')
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:850}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await page.setContent(html.replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',()=> '\naudible=false;window.playTrack='+playTrack+'\n</script>'))
    await page.waitForFunction(()=>!!window.playTrack,null,{polling:25,timeout:7000})
    const play=masks=>page.evaluate(masks=>window.playTrack(masks),masks)
    await page.click('#drill')
    const cases=new Set()
    let boundaries=0
    for(const take of practiceTakes()){
      const {route,setup,pairs}=take
      const id=setup.fighters[0]
      const {book}=payload.roster.find(f=>f.id===id)
      await page.click('#kits button[data-book="'+book+'"]')
      await page.click('#script')
      await page.selectOption('#reaction','manual')
      await page.selectOption('#range','1')
      await page.getByText('Apply & reset',{exact:true}).click()
      await page.click('#record')
      const track=await play(pairs.map(p=>p[1]))
      await page.click('#record')
      await page.click('#replay')
      assert.deepEqual(await play(pairs.map(()=>0)),track)
      const reference=runReplay(take)
      for(let pass=0;pass<2;pass++){
        await page.click('#script')
        await page.getByText('Fight clip',{exact:true}).click()
        const frames=await play(pairs.map(p=>p[0]))
        const diff=firstDivergence(take,reference,frames)
        assert.equal(diff,null,id+' '+route+' '+JSON.stringify(diff)?.slice(0,500))
        boundaries+=frames.length
      }
      cases.add(id+'/'+route)
    }
    for(const id of ['sluice','wick'])for(const route of ['low','throw','punish'])
      assert.ok(cases.has(id+'/'+route),id+' '+route)
    assert.deepEqual(errors,[])
    console.log(cases.size,'Practice recordings, replay and two Fight clip passes,',boundaries,'matching boundaries')
  } finally {await browser.close()}
}
verify().catch(e=>{console.error(e);process.exitCode=1})
