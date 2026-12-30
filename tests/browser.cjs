// Run after ./build.sh with Playwright installed.
const { chromium } = require('playwright')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const root=path.resolve(__dirname,'..')
const out=path.join(root,'.tools')
fs.mkdirSync(out,{recursive:true})
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await b.newPage({viewport:{width:1280,height:832}})
    const errors=[]
    page.on('pageerror',e=>{errors.push(e);console.log(e)})
    await page.addInitScript(()=>{
      let cb, clock=0
      window.requestAnimationFrame=f=>{cb=f}
      window.framesForward=(n)=>{
        if(!cb)throw Error('Game failed to start')
        while(n--) cb(clock+=1000/60+.001)
      }
    })
    await page.goto(pathToFileURL(path.join(root,'Bloodsport.html')).href)
    await page.waitForFunction(()=>window.framesForward && !document.getElementById('game').getContext('2d').getImageData(0,0,1280,720).data.every((v,i)=>i%4===3||v===0),null,{polling:100,timeout:4000})
    const frames=n=>page.evaluate(n=>framesForward(n),n)
    const key=k=>page.keyboard.press(k)
    const snap=name=>page.screenshot({path:path.join(out,name+'.png')})
    const panel=()=>page.locator('#overlay').innerText()
    // Count the bright portion of the dummy's life bar, excluding its
    // darker damage trail. This runs on the unmodified offline file.
    const life=()=>page.locator('#game').evaluate(c=>{
      const line=c.getContext('2d').getImageData(705,77,516,1).data
      let pixels=0
      for(let i=0;i<line.length;i+=4)if(line[i]>200)pixels++
      return pixels
    })
    async function starter(fighter) {
      const full=await life()
      await key('u');await frames(6)
      await key('j');await frames(12)
      // Practice faces right. Sample down, forward and punch on separate ticks.
      for(const k of 'sdu'){await key(k);await frames(1)}
      await frames(16)
      for(const k of 'sdsd'){await key(k);await frames(1)}
      const wave=await life()
      assert.ok(full-wave>80,fighter+' starter missed')
      if(fighter==='Jin')await snap('combo')
      await key('u');await frames(30)
      await snap(fighter==='Jin'?'super':'rei')
      await frames(32)
      assert.ok(wave-(await life())>75,fighter+' super missed')
    }
    await frames(4)
    await snap('look')
    const colors=await page.evaluate(()=>{
      const p=document.getElementById('game').getContext('2d').getImageData(0,0,1280,720).data
      let others=0
      for(let i=0;i<p.length;i+=4) if(p[i+1]||p[i+2])others++
      return others
    })
    assert.equal(colors,0)
    await key('m')
    await snap('moves')
    assert.match(await panel(),/Solar flare/)
    assert.match(await panel(),/↓ ↘ → ↓ ↘ → \+ Punch/)
    await page.locator('#overlay').getByText('Practice',{exact:true}).click()
    await frames(1)
    // Each strength currently uses its family's prototype. On the tenth
    // update Jin's punches and kicks have distinct visible damage.
    const full=await life()
    for(const k of 'uiojkl') {
      await key('r');await key(k);await frames(10)
      const loss=full-await life()
      assert.ok('uio'.includes(k)?loss>=15&&loss<=20:loss>=33&&loss<=39,'wrong attack for '+k+' (lost '+loss+' bright pixels)')
    }
    await key('r');await frames(1)
    await starter('Jin')
    await frames(27)
    await snap('finish')
    await key('r');await key('.')
    await key('u');await key('.')
    const frozen=()=>page.locator('#game').evaluate(c=>c.toDataURL())
    const before=await frozen()
    await frames(4)
    assert.equal(await frozen()===before,true)
    await key('.')
    assert.equal(await frozen()!==before,true)
    await key('Enter')
    await key('Tab');await frames(1);await key('m')
    assert.match(await panel(),/Nightfall/)
    await key('m')
    await starter('Rei')
    await key('p')
    await page.getByText('Title',{exact:true}).click()
    await key('Enter');await frames(40)
    await snap('fight')
    await key('p')
    assert.match(await panel(),/Paused/i)
    await key('Escape')
    await frames(2100)
    await snap('end')
    assert.match(await panel(),/Defeat/i)
    await key('Enter');await frames(3)
    assert.equal(await page.locator('#overlay').isVisible(),false)
    await key('p')
    await page.getByText('Title',{exact:true}).click()
    await page.locator('#drill').click()
    await frames(1)
    await key('g');await frames(1)
    await key('p')
    assert.match(await panel(),/Dummy guard off/i)
    assert.equal(errors.length,0)
    console.log('Opening palette, guides, both motion combos, match, pause and rematch passed')
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
