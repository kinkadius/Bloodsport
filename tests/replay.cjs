// Run after ./build.sh. Compare the packaged game's real draw path against
// the raw WebAssembly module in Node, with no DOM, keyboard or CPU callbacks.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {resolve} = require('node:path')
const {chromium} = require('playwright')
const file = name => readFileSync(resolve(__dirname, '..', name))

// Inject into the test page only. Keep the game's private bindings private in
// the distributed HTML. Drive draws explicitly, independent of wall time.
function rendered(id, inputs) {
  seats=[id,1-id]
  begin(2)
  return inputs.map(([a, b]) => {
    wasm.bs_step2(ptr, a, b)
    match = state()
    t++
    draw()
    return state()
  })
}

// Check every 16-bit sample independently, including the facing bit
// captured before movement. A crossover must not rewrite earlier samples.
function checkHistory(trace, inputs) {
  // Direct engine calls also exercise the three internal controller signals.
  const keys = 1|2|4|8|16|32|64|128|256|2048|4096|8192|16384
  function sample(mask) {
    if ((mask & 3) === 3) mask &= ~3
    if ((mask & 12) === 12) mask &= ~12
    return mask & keys
  }
  for (const [slot,key] of ['p','cpu'].entries()) {
    const history = Array(9).fill(0)
    for (const [n,g] of trace.entries()) {
      const f = g[key]
      const mask = sample(inputs[n][slot]), old = n ? sample(inputs[n-1][slot]) : 0
      const dir = n ? trace[n-1][key].dir : slot ? -1 : 1
      const where = `${key} at tick ${n}`
      assert.equal(f.previous,mask,where)
      assert.equal(f.pressed,mask & ~old,where)
      assert.equal(f.released,old & ~mask,where)
      assert.equal(f.input_dir,dir,where)
      history.unshift(mask | (dir < 0 ? 32768 : 0))
      history.pop()
      for (const [i,sample] of history.entries()) {
        assert.equal(f['history_'+i],sample,where+' history '+i)
      }
    }
  }
}

async function verify() {
  const {instance} = await WebAssembly.instantiate(file('.tools/game.wasm'))
  const wasm = instance.exports
  wasm.__wasm_call_ctors?.()
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined, args:['--disable-gpu']})
  try {
    const page = await browser.newPage()
    page.on('pageerror', error => { throw error })
    const html = file('Bloodsport.html').toString()
    await page.setContent(html.replace('<script type="module">', '$&window.requestAnimationFrame=()=>0;')
      .replace('</script>', () => '\nwindow.rendered = ' + rendered.toString() +
        '\nwindow.practice = () => { seats=[0,1]; begin(2) }' +
        '\nwindow.runTicks = n => { while(n--) tick(); return state() }\n</script>'))
    await page.waitForFunction(() => window.rendered !== undefined, null, {polling:50,timeout:5000})

    // Start close, guard a poke, change both masks during hitstop, then
    // exercise a super freeze and a counterattack with each fighter pairing.
    const inputs = Array.from({length:210}, (_,i) => [
      ({0:16, 6:32, 42:128, 46:8, 47:2, 48:1024})[i] || 0,
      i < 6 ? 256 : ({6:8, 7:1, 8:16, 46:8, 47:1, 48:1024, 121:64, 155:64})[i] || 0
    ])
    // Pass all strengths through both the renderer and the raw module.
    const strengths = [16,2048,4096,32,8192,16384]
    for (const [i,button] of strengths.entries()) {
      const pair = [button, strengths[5-i]]
      inputs.push(pair,pair,[0,0])
    }
    inputs.push([30768,30768],[6160,24608],[0,0],[3,12],[12,3],[15,15],[0,0])
    for (const id of [0,1]) {
      const trace = await page.evaluate(([id, input]) => window.rendered(id, input), [id, inputs])
      checkHistory(trace, inputs)
      for (const key of ['p','cpu']) {
        assert.equal(trace[47][key].quarter,16)
        assert.equal(trace[48][key].quarter,0)
      }
      const fields = Object.keys(trace[0]).flatMap(k => typeof trace[0][k] === 'object'
        ? Object.keys(trace[0][k]).map(f => [k,f]) : [[k]])
      const ptr = wasm.blood_alloc(fields.length * 4,16)
      wasm.bs_pair(ptr,id,1-id,2,188)
      const contacts = []
      for (const [n,g] of trace.entries()) {
        const [a,b] = inputs[n]
        wasm.bs_step2(ptr,a,b)
        const words = new Int32Array(wasm.memory.buffer,ptr,fields.length)
        fields.forEach(([k,f],j) => {
          const expected = f ? g[k][f] : g[k]
          assert.equal(words[j],expected,`P1=${id} tick=${n} inputs=${a},${b} field=${fields[j].join('.')}`)
        })
        assert.equal(g.sim_tick,n+1)
        if (n && trace[n-1].freeze) {
          assert.equal(g.frame,trace[n-1].frame)
          assert.equal(g.freeze,trace[n-1].freeze-1)
          for (const key of ['p','cpu']) for (const field of ['x','y','vx','vy','age'])
            assert.equal(g[key][field],trace[n-1][key][field],`frozen ${key}.${field} tick ${n}`)
        }
        if (g.event >= 1 && g.event <= 4) contacts.push(n)
      }
      assert.ok(trace.some(g => g.event === 2 && g.p.stop > 0 && g.cpu.stop > 0), 'missing block')
      assert.ok(trace.some(g => g.event === 5 && g.freeze > 0), 'missing super freeze')
      assert.ok(trace.some(g => g.event === 4 && g.cpu.hp < 1000), 'missing super hit')
      assert.equal(trace[121].cpu.knockdown,1)
      assert.equal(trace[121].cpu.attack,0)
      assert.ok(trace.slice(122,155).some(g => g.cpu.wake === 1))
      assert.equal(trace[155].cpu.attack,4)
      assert.ok(trace.some(g => g.p.hp < 1000), 'missing P2 hit')
      wasm.blood_free(ptr,fields.length * 4)
      console.log(`P1=${id}: matched ${fields.length} words on ${trace.length} rendered/headless ticks, contact ticks ${contacts}`)
    }

    // Jump over the other fighter, then both press forward + punch + kick.
    // Keep holding past buffer expiry to detect accidental retriggering.
    const swap = Array.from({length:60}, (_,i) => i===0 ? [6,0] : i<48 ? [0,0] : [49,50])
    const crossed = await page.evaluate(input => window.rendered(0,input),swap)
    checkHistory(crossed,swap)
    assert.equal(crossed[48].p.dir,-1)
    assert.equal(crossed[48].cpu.dir,1)
    for (const key of ['p','cpu']) {
      assert.equal(crossed[48][key].throw_dir,1)
      assert.equal(crossed[48][key].throw_ttl,7)
      assert.equal(crossed[54][key].throw_ttl,1)
      assert.equal(crossed[55][key].throw_ttl,0)
      assert.equal(crossed.at(-1)[key].throw_ttl,0)
    }
    console.log('Both input histories, crossover and held chord expiry passed')

    // Buffer a grounded special, then jump while the opponent's super
    // freezes the action. Only the newer command may run on thaw.
    const thaw = [[128,0],[0,64],[0,4],...Array.from({length:14},()=>[0,0])]
    const queued = await page.evaluate(input => window.rendered(0,input),thaw)
    checkHistory(queued,thaw)
    assert.equal(queued[1].cpu.ttl,8)
    assert.equal(queued[12].freeze,0)
    assert.equal(queued[12].cpu.y,0)
    assert.equal(queued[13].cpu.pre_jump,3)
    assert.equal(queued[13].cpu.y,0)
    assert.equal(queued[16].cpu.y,20)
    assert.equal(queued[13].cpu.attack,0)
    assert.equal(queued[13].cpu.ttl,0)
    console.log('Jump superseded the buffered ground attack on thaw')

    const keys = page.keyboard
    const advance = n => page.evaluate(n => window.runTicks(n),n)
    for (const [i,code] of [...'uiojkl'].entries()) {
      await page.evaluate(() => window.practice())
      await keys.down(code)
      const pressed = (await advance(1)).p
      assert.equal(pressed.pressed,strengths[i],code)
      assert.equal(pressed.attack,i < 3 ? 1 : 2,code)
      const held = (await advance(1)).p
      assert.equal(held.previous,strengths[i],code)
      assert.equal(held.pressed,0,code)
      await keys.up(code)
      assert.equal((await advance(1)).p.released,strengths[i],code)
    }
    console.log('Six independent keyboard strengths preserved on press, hold and release')

    // Holding U through a completed quarter circle must not fire a wave
    // because a panel cleared the keyboard. A real release still works.
    for (const action of ['pause','guide','release-paused','blur','release']) {
      await page.evaluate(() => window.practice())
      await keys.down('u')
      await advance(34)
      await keys.down('s')
      await advance(1)
      await keys.up('s')
      await keys.down('d')
      const prior = await advance(1)
      assert.equal(prior.p.quarter,16)
      if (action === 'release') await keys.up('u')
      else {
        const panel = action === 'guide' ? 'm' : 'p'
        if (action === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
        else await keys.press(panel)
        if (action === 'release-paused') await keys.up('u')
        assert.equal((await advance(3)).sim_tick,prior.sim_tick)
        await keys.press(panel)
      }
      const g = await advance(1)
      assert.equal(g.sim_tick,prior.sim_tick+1)
      assert.equal(g.p.attack,action === 'release' ? 4 : 0,action)
      if (action === 'pause' || action === 'guide') {
        assert.equal(g.p.released,0)
        assert.equal(g.p.previous,18)
      }
      if (action === 'blur') assert.equal(g.p.previous,0)
      await keys.up('u')
      await keys.up('d')
    }
    console.log('Held inputs, panel transitions, focus loss and live release passed')
  } finally {
    await browser.close()
  }
}
verify().catch(e => {console.error(e); process.exitCode=1})
