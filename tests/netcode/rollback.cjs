// Two GGRS sessions in one offline browser. An uninterrupted Node instance of
// the same packaged Blood WASM supplies the independent reference.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {resolve} = require('node:path')
const {chromium} = require('playwright')
const read = path => readFileSync(resolve(__dirname, '../..', path))

// Injected into the same offline page as exercise(). Time the copy path in
// bulk because a single operation is shorter than the browser clock resolution.
function measureCopies() {
  const machine = {save: () => word(ptr, count), load: (_, source) => word(ptr, count).set(source)}
  const before = snapshots.save()
  const roundTrips = n => window.probe.round_trips(machine, n)
  roundTrips(1000)
  const samples = 20000, start = performance.now()
  roundTrips(samples)
  const meanUs = (performance.now() - start) * 1000 / samples
  if (snapshots.compare(before, snapshots.save())) throw Error('copy changed state')
  return {bytes: machine.save().byteLength, samples, meanUs: Number(meanUs.toFixed(3))}
}

// Injected only into the test page. All three simulations have separate memory.
function exercise({trace, initial, gaps = {}, limit = 12, avertedKO}) {
  const {pairs} = trace
  const length = pairs.length
  const module = new WebAssembly.Module(Uint8Array.fromBase64(payload.wasm))
  const fields = payload.match.flatMap(([key, type]) =>
    type === 'i32' ? [key] : payload.fighter.map(name => key + '.' + name))
  const tick = fields.indexOf('sim_tick')
  const size = fields.length
  const pair = new window.probe.Pair(limit)
  const timings = []
  function check(ok, why) {
    if (!ok) throw Error(why)
  }

  function endpoint(seat) {
    const blood = new WebAssembly.Instance(module).exports
    blood.__wasm_call_ctors?.()
    const address = blood.blood_alloc(size * 4, 16)
    const words = () => new Int32Array(blood.memory.buffer, address, size)
    const snapshots = matchSnapshots(payload, blood, address)
    snapshots.restore(initial)
    const timeline = eventTimeline()
    // Test observations only. GGRS cells provide the actual rollback history.
    const frames = new Int32Array(size * length)
    const inputs = [], published = []
    let confirmed = -1, drains = 0
    const stats = {saves: 0, loads: 0, advances: 0, maxDepth: 0, predictions: 0,
      stalls: 0, predictedKO: false, pulseChecks: 0}
    const machine = {
      save(frame) {
        const view = words()
        check(view[tick] === frame, 'save tick ' + frame)
        stats.saves++
        return view // wasm-bindgen copies the view into the Rust Vec
      },
      load(frame, source) {
        const view = words()
        check(frame > confirmed && frame < view[tick], 'invalid rewind to ' + frame)
        check(source.length === size && source[tick] === frame, 'invalid cell')
        stats.loads++
        stats.maxDepth = Math.max(stats.maxDepth, view[tick] - frame)
        view.set(source) // borrowed Rust slice, consumed synchronously
      },
      advance(a, b, predicted) {
        const t = words()[tick]
        check(t > confirmed, 'replayed confirmed tick ' + t)
        // One final protocol request drains the last real input. Do not
        // consume an extra pair, repeat the result, or resume this session.
        if (t === length) { drains++; return }
        const masks = [a, b]
        if (predicted) {
          stats.predictions++
          check(!(masks[1 - seat] & 1024), 'repeated interruption')
          if (pairs[t - 1]?.[1 - seat] & 1024) stats.pulseChecks++
        }
        blood.bs_step2(address, a, b)
        const state = snapshots.read()
        check(state.sim_tick === t + 1, 'Blood did not consume tick ' + t)
        if (t === avertedKO && predicted && state.phase === 2 && state.finish_tick === t)
          stats.predictedKO = true
        inputs[t] = masks
        frames.set(words(), t * size)
        timeline.record(state)
        stats.advances++
      }
    }
    function step(t, stall) {
      const mask = pairs[t]?.[seat] ?? 0
      check((mask & ~0x7c3f) === 0 && blood.bs_clean(mask) === mask, 'invalid player input')
      check(pair.frame(seat) === t, 'protocol clock before ' + t)
      const start = performance.now()
      const through = pair.step(seat, mask, machine)
      timings.push(performance.now() - start)
      check(pair.frame(seat) === t + (stall ? 0 : 1), 'unexpected pacing at ' + t)
      check(words()[tick] === Math.min(length, pair.frame(seat)), 'Blood clock at ' + t)
      if (stall) stats.stalls++
      check(through >= confirmed && through < length, 'confirmation ' + through)
      while (confirmed < through) {
        const i = ++confirmed
        check(inputs[i].every((m, p) => m === pairs[i][p]), 'wrong confirmed pair ' + i)
      }
      const events = timeline.confirm(confirmed)
      check(events.every(event => event.tick <= confirmed), 'speculative dispatch')
      published.push(...events)
    }
    function finish() {
      check(confirmed === length - 1 && drains === 1, 'undrained session')
      check(stats.saves && stats.loads && stats.advances > length, 'no real correction')
      check(stats.maxDepth <= limit + (gaps[0] ? 1 : 0), 'history limit')
      return {stats, published, frames: new Uint8Array(frames.buffer).toBase64()}
    }
    return {step, finish}
  }

  const peers = [endpoint(0), endpoint(1)]
  // Both directions normally receive the preceding tick. Lose the first
  // send of a gap and hold subsequent messages, including retries. Release
  // in reverse order and duplicate the newest. No network socket is involved.
  const releases = new Map(), held = new Set()
  for (const [key, count] of Object.entries(gaps)) {
    const first = Number(key)
    for (let t = first + 1; t < first + count; t++) held.add(t)
    // With no prior confirmation GGRS 0.13 permits one more prediction.
    const ceiling = first === 0 ? limit + 1 : limit
    releases.set(first + count, {expectStall: count === ceiling})
  }
  let impairedBatches = 0, droppedMessages = 0
  for (let t = 0; t <= length; t++) {
    const gap = releases.get(t)
    if (gap?.expectStall) for (const peer of peers) peer.step(t, true)
    if (!held.has(t)) for (const seat of [0, 1]) {
      const count = pair.deliver(seat, !!gap)
      if (gap) {
        check(count >= 2, 'missing impairment batch')
        impairedBatches++
      }
    }
    for (const peer of peers) peer.step(t, false)
    if (gaps[t]) for (const seat of [0, 1]) {
      const dropped = pair.discard(seat)
      check(dropped > 0, 'missing send to discard')
      droppedMessages += dropped
    }
  }
  pair.free()
  timings.sort((a, b) => a - b)
  const percentile = p => Number(timings[Math.ceil(timings.length * p) - 1].toFixed(3))
  return {peers: peers.map(peer => peer.finish()), impairedBatches, droppedMessages,
    stepMs: {calls: timings.length, p95: percentile(.95), p99: percentile(.99),
      worst: percentile(1), overBudget: timings.filter(t => t > 1000 / 60).length}}
}

async function verify() {
  const {readReplay, runReplay} = await import('../../tools/replay.mjs')
  const {delayedMatch} = await import('../forced-rollback.mjs')
  const {eventTimeline} = await import('../../src/events.js')
  const {payload} = await import('../packaged.mjs')
  const browser = await chromium.launch({executablePath: process.env.CHROME_BIN || undefined})
  try {
    const page = await browser.newPage({offline: true}), errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('unexpected network') })
    const html = read('Bloodsport.html').toString()
    await page.setContent(html.replace('<script type="module">', '$&window.requestAnimationFrame=()=>0;')
      .replace('</script>', () => '\nwindow.exercise=' + exercise +
        '\nwindow.measureCopies=' + measureCopies + '\n</script>'))
    await page.waitForFunction(() => !!window.exercise, null, {polling: 25, timeout: 6000})
    const copy = await page.evaluate(async ({js, binary}) => {
      const url = URL.createObjectURL(new Blob([js], {type: 'text/javascript'}))
      window.probe = await import(url)
      URL.revokeObjectURL(url)
      probe.initSync({module: Uint8Array.fromBase64(binary)})
      return window.measureCopies()
    }, {js: read('.tools/netcode/probe.js').toString(),
      binary: read('.tools/netcode/probe_bg.wasm').toString('base64')})
    console.log(JSON.stringify({chromium: browser.version(), copy}))
    const left = delayedMatch(1), right = delayedMatch(2)
    const normal = {trace: readReplay(), limit: left.limit}
    const startup = {...normal, gaps: {0: left.limit + 1}}
    for (const scenario of [normal, startup, left, right]) {
      const {trace, avertedKO, limit} = scenario, clean = runReplay(trace)
      const line = eventTimeline()
      const fields = payload.match.flatMap(([key, type]) => type === 'i32'
        ? [[key]] : payload.fighter.map(field => [key, field]))
      const expected = new Int32Array(trace.pairs.length * fields.length)
      for (const {tick, state} of clean.slice(1)) {
        line.record(state)
        expected.set(fields.map(([key, name]) => name ? state[key][name] : state[key]),
          (tick - 1) * fields.length)
      }
      const events = line.confirm(trace.pairs.length - 1)
      const {peers, impairedBatches, droppedMessages, stepMs} = await page.evaluate(
        s => window.exercise(s), {...scenario, initial: clean[0]})
      assert.equal(impairedBatches, 2 * Object.keys(scenario.gaps ?? {}).length)
      assert.ok(droppedMessages >= impairedBatches)
      for (const {frames, published, stats} of peers) {
        const bytes = Buffer.from(frames, 'base64')
        assert.equal(bytes.length, expected.byteLength)
        const actual = new Int32Array(bytes.buffer, bytes.byteOffset, expected.length)
        const first = actual.findIndex((value, i) => value !== expected[i])
        if (first !== -1) assert.fail(JSON.stringify({tick: Math.floor(first / fields.length),
          field: fields[first % fields.length].join('.'), expected: expected[first], actual: actual[first]}))
        assert.deepEqual(published, events)
        if (avertedKO !== undefined) {
          assert.equal(stats.maxDepth, limit)
          assert.ok(stats.stalls > 0)
          assert.equal(published.filter(e => e.kind === 14).length, 1)
        } else assert.ok(stats.pulseChecks > 0)
      }
      if (avertedKO !== undefined) {
        assert.ok(peers.some(p => p.stats.predictedKO))
        assert.equal(clean[avertedKO + 1].state.phase, 1)
        assert.ok(events.some(e => e.tick === avertedKO && e.kind === 8))
      }
      if (scenario === startup) {
        assert.ok(peers.every(p => p.stats.stalls === 1))
        assert.ok(peers.some(p => p.stats.maxDepth === limit + 1))
      }
      console.log(JSON.stringify({fighters: trace.setup.fighters, gaps: scenario.gaps ?? {},
        confirmedPerPeer: clean.length - 1,
        eventsPerPeer: events.length, impairedBatches, droppedMessages, stepMs,
        peers: peers.map(p => p.stats)}))
    }
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
}
verify().catch(error => { console.error(error); process.exitCode = 1 })
