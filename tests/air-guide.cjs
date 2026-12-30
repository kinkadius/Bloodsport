// Run against the isolated package build staged by tests/air-actions.mjs.
// Exercise real keyboard bindings, the move guide and the live Practice view.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {chromium}=require('playwright')

async function verify() {
  const html=readFileSync(process.argv[2]||'.tools/air-test/Bloodsport.html','utf8')
  const data=JSON.parse(html.match(/const payload = (.*);\n/)[1])
  const move=(id,cmd)=>data.records.find(m=>m?.fighterId===id&&m.input.command===cmd)
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--disable-gpu']})
  try {
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:850}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await page.setContent(html.replace('<script type="module">','$&window.requestAnimationFrame=()=>0;')
      .replace('</script>',`
        window.inspectAction=()=>{
          const f=match.p,v=practiceView(f)
          return {id:payload.records[f.record]?.id,age:f.age,cel:celKey(f,match.cpu),
            name:v.name,phase:v.phase,boxes:v.boxes.map(b=>b.kind),events:match.event_count}
        }
      </script>`))
    await page.waitForFunction(()=>!!window.inspectAction,null,{polling:25,timeout:7000})
    const press=k=>page.keyboard.press(k)
    const step=async()=>{await press('.');return page.evaluate(()=>window.inspectAction())}
    const drill=name=>page.locator('#kits').getByText(name,{exact:true}).click()
    const commands=['8LP','8MP','8HP','8LK','8MK','8HK']
    const checkGuide=async(id,cmd)=>{
      const m=move(id,cmd)
      const cells=await page.locator('tr[data-move="'+m.id+'"] td').allTextContents()
      assert.deepEqual(cells.slice(0,2),[m.name,cmd])
      assert.equal(+cells[3],m.phases.at(-1).to+1)
      assert.doesNotMatch(cells[2],/undefined/)
      if(m.phases[0].kind==='action'){
        assert.match(cells[2],/^N1/)
        assert.deepEqual(cells.slice(4,8),['—','—','—','—'])
      }else assert.equal(parseInt(cells[7]),m.outcomes.damage)
    }
    await page.click('#drill')
    await drill('Rill')
    await press('m')
    for(const cmd of [...commands,'HP+HK'])await checkGuide('rill',cmd)
    assert.match(await page.innerText('#overlay'),/8 airborne/)
    await press('m')
    const activeCels=new Set()
    for(const [i,cmd] of commands.entries()) {
      await press('r')
      await press('Space')
      for(let n=0;n<6;n++)await step()
      await press('uiojkl'[i])
      const m=move('rill',cmd)
      let current=await step()
      assert.equal(current.id,m.id)
      assert.equal(current.name,m.name)
      const active=m.phases.find(p=>p.kind==='active')
      for(let t=0;t<active.from;t++)current=await step()
      assert.equal(current.phase,'ACTIVE')
      assert.ok(current.boxes.includes('hit'))
      assert.equal(current.cel,m.cues.findLast(c=>c.tick<current.age).cel)
      activeCels.add(current.cel)
      assert.equal(await page.textContent('#playerView .moveName'),m.name)
    }
    assert.equal(activeCels.size,6)
    for(const id of ['rill','wick']) {
      const m=move(id,'HP+HK')
      if(id==='wick'){
        await drill('Wick')
        await press('m')
        await checkGuide(id,'HP+HK')
        await press('m')
      }
      await press('r')
      for(const k of ['o','l'])await page.keyboard.down(k)
      let frame=await step()
      for(const k of ['o','l'])await page.keyboard.up(k)
      assert.equal(frame.id,m.id)
      if(id==='rill'){
        for(let age=1;age<=m.phases[0].to;age++) {
          assert.equal(frame.id,m.id)
          assert.equal(frame.age,age)
          assert.equal(frame.phase,'ACTION')
          assert.equal(frame.cel,m.cues.findLast(c=>c.tick<age).cel)
          assert.deepEqual(frame.boxes.filter(b=>b!=='hurt'),[])
          assert.equal(frame.events,0)
          assert.match(await page.textContent('#playerView .intervals'),/^N1/)
          frame=await step()
        }
        assert.notEqual(frame.id,m.id)
      }
    }
    assert.deepEqual(errors,[])
    console.log('Offline move guide, six air commands, personal strike and non-striking action passed')
  } finally {await browser.close()}
}
verify().catch(e=>{console.error(e);process.exitCode=1})
