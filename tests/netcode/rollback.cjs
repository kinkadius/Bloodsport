// Two GGRS sessions in one offline browser. An uninterrupted Node instance of
// the same packaged Blood WASM supplies the independent reference.
const assert = require('node:assert/strict')
const {readFileSync, writeFileSync} = require('node:fs')
const {resolve} = require('node:path')
const {chromium} = require('playwright')
const read = path => readFileSync(resolve(__dirname, '../..', path))

// Warm the two wasm-bindgen copies without including simulation or validation.
function measureCopies() {
  const buffer = new Int32Array(window.cellWords)
  buffer.fill(123)
  const machine = {save: () => buffer, load: (_, source) => buffer.set(source)}
  const roundTrips = n => window.probe.round_trips(machine, n)
  roundTrips(1000)
  const samples = 20000, start = performance.now()
  roundTrips(samples)
  const meanUs = (performance.now() - start) * 1000 / samples
  if (!buffer.every(word => word === 123)) throw Error('copy changed state')
  return {bytes: buffer.byteLength, samples, meanUs: Number(meanUs.toFixed(3))}
}

function exercise({trace, initial, gaps = {}, limit, avertedKO, capture, asymmetric}) {
  const {payload, createRollback, probe} = window
  const {pairs} = trace
  const length = pairs.length
  const module = new WebAssembly.Module(Uint8Array.fromBase64(payload.wasm))
  const fields = payload.match.flatMap(([key, type]) => type === 'i32'
    ? [[key]] : payload.fighter.map(name => [key, name]))
  const timings = []
  const sentThrough = [-1, -1], deliveredThrough = [-1, -1]
  function deliver(seat, impair) {
    const count = pair.deliver(seat, impair)
    // Even a correct prediction cannot publish before remote delivery.
    if (count) deliveredThrough[seat] = sentThrough[1 - seat]
    return count
  }
  function check(ok, why) {
    if (!ok) throw Error(why)
  }

  function endpoint(seat) {
    const blood = createRollback({module, payload, initial, capacity: limit + 1})
    const frames = new Int32Array(fields.length * length)
    const checksums = [], published = [], prefix = []
    let confirmed = -1
    const stats = {saves: 0, loads: 0, advances: 0, maxDepth: 0, predictions: 0,
      stalls: 0, predictedKO: false, pulseChecks: 0}
    // Observe the actual GGRS request stream without owning rollback history.
    const machine = {
      ...blood,
      save(frame) {
        stats.saves++
        const cell = blood.save(frame)
        window.cellWords = cell.length
        return cell
      },
      load(frame, source) {
        stats.loads++
        stats.maxDepth = Math.max(stats.maxDepth, blood.frame() - frame)
        blood.load(frame, source)
      },
      advance(a, b, predicted) {
        const t = blood.frame()
        check(t > confirmed, 'replayed confirmed tick ' + t)
        if (predicted) {
          stats.predictions++
          check(!([a, b][1 - seat] & 1024), 'repeated interruption')
          if (pairs[t - 1]?.[1 - seat] & 1024) stats.pulseChecks++
        }
        blood.advance(a, b, predicted)
        if (t === avertedKO && predicted) {
          const state = blood.snapshot().state
          if (state.phase === 2 && state.finish_tick === t) stats.predictedKO = true
        }
        stats.advances++
      }
    }
    function step(t, stall, retry) {
      const mask = pairs[t]?.[seat] ?? 0
      check(pair.frame(seat) === t, 'protocol clock before ' + t)
      // A device change on retry must not replace the stalled frame's sample.
      const start = performance.now()
      const rows = pair.step(seat, retry ? mask ^ 16 : mask)
      timings.push(performance.now() - start)
      sentThrough[seat] = t
      const stalled = pair.frame(seat) === t
      if (stall !== undefined) check(stall === stalled, 'unexpected pacing at ' + t)
      if (stalled) stats.stalls++
      for (const {tick, inputs, snapshot, checksum, events} of rows) {
        check(tick <= deliveredThrough[seat], 'confirmed before delivery ' + tick)
        check(tick === ++confirmed && tick < length && snapshot.tick === tick + 1,
          'noncontiguous confirmation ' + tick)
        check(inputs.length === 2 && inputs.every((m, p) => m === pairs[tick][p]),
          'wrong confirmed pair ' + tick)
        check(events.every(e => e.tick === tick), 'event on wrong tick')
        published.push(...events)
        checksums.push(checksum)
        if (tick <= capture) prefix.push(snapshot)
        const state = snapshot.state
        frames.set(fields.map(([key, name]) => name ? state[key][name] : state[key]),
          tick * fields.length)
      }
    }
    function finish() {
      check(confirmed === length - 1, 'undrained session')
      check(stats.saves && stats.loads && stats.advances > length, 'no real correction')
      check(stats.maxDepth <= limit, 'history limit')
      return {stats, published, prefix, checksums, frames: new Uint8Array(frames.buffer).toBase64()}
    }
    return {machine, step, finish}
  }

  const peers = [endpoint(0), endpoint(1)]
  const pair = new probe.Pair(limit, ...peers.map(peer => peer.machine))
  // Both directions normally receive the preceding tick. Lose the first
  // send of a gap and hold subsequent messages, including retries. Release
  // in reverse order and duplicate the newest. No network socket is involved.
  const releases = new Map(), held = new Set()
  for (const [key, count] of Object.entries(gaps)) {
    const first = Number(key)
    for (let t = first + 1; t < first + count; t++) held.add(t)
    releases.set(first + count, {expectStall: count === limit})
  }
  let impairedBatches = 0, droppedMessages = 0
  if (asymmetric) {
    // Hold one direction at a time. Each side can run ahead of its stalled
    // partner and receive a burst of earlier samples after the link clears.
    const retry = [false, false]
    for (let turn = 0; turn < length * 4; turn++) {
      for (const seat of [0, 1]) {
        const first = 8 + 48 * seat
        if (turn < first || turn >= first + 32) deliver(seat, turn === first + 32)
      }
      for (const seat of [0, 1]) {
        const t = pair.frame(seat)
        if (t >= length) continue
        peers[seat].step(t, undefined, retry[seat])
        retry[seat] = pair.frame(seat) === t
      }
      if (pair.frame(0) === length && pair.frame(1) === length) break
    }
    // Drain the recording together, leaving the neutral tail unconfirmed.
    for (const seat of [0, 1]) deliver(seat, false)
    for (const peer of peers) peer.step(length, false)
  } else {
    for (let t = 0; t <= length; t++) {
      const gap = releases.get(t)
      if (gap?.expectStall) for (const peer of peers) peer.step(t, true)
      if (!held.has(t)) for (const seat of [0, 1]) {
        const count = deliver(seat, !!gap)
        if (gap) {
          check(count >= 2, 'missing impairment batch')
          impairedBatches++
        }
      }
      for (const peer of peers) peer.step(t, false, gap?.expectStall)
      if (gaps[t]) for (const seat of [0, 1]) {
        const dropped = pair.discard(seat)
        check(dropped > 0, 'missing send to discard')
        droppedMessages += dropped
      }
    }
  }
  pair.free()
  timings.sort((a, b) => a - b)
  const percentile = p => Number(timings[Math.ceil(timings.length * p) - 1].toFixed(3))
  return {peers: peers.map(peer => peer.finish()), impairedBatches, droppedMessages,
    stepMs: {calls: timings.length, p95: percentile(.95), p99: percentile(.99),
      worst: percentile(1), overBudget: timings.filter(t => t > 1000 / 60).length}}
}

function verifyBounds(initial) {
  const module = new WebAssembly.Module(Uint8Array.fromBase64(payload.wasm))
  const start = capacity => createRollback({module, payload, initial, capacity})
  function rejects(call, message) {
    try { call() } catch (e) { if (String(e).includes(message)) return }
    throw Error('Expected ' + message)
  }
  for (const limit of [0, 13, 126])
    rejects(() => new probe.Pair(limit, start(128), start(128)), 'prediction limit')
  rejects(() => new probe.Pair(12, start(12), start(13)), 'capacity')
  const pair = new probe.Pair(12, start(13), start(13))
  for (const sample of [NaN, '16', null, 1.5, 65552, -65520])
    rejects(() => pair.step(0, sample), 'integer')
  rejects(() => pair.step(0, 64), 'human input')
  rejects(() => pair.step(0, 0), 'failed session')
  pair.free()
  const broken = {...start(13), save: () => { throw Error('checkpoint failure') }}
  const other = new probe.Pair(12, broken, start(13))
  rejects(() => other.step(0, 0), 'checkpoint failure')
  rejects(() => other.step(0, 0), 'failed session')
  other.free()
}

function checksum(bytes) {
  let sum = 2166136261
  for (const byte of bytes) sum = Math.imul(sum ^ byte, 16777619)
  return sum >>> 0
}

async function verify() {
  const {readReplay, runReplay, firstDivergence} = await import('../../tools/replay.mjs')
  const {delayedMatch} = await import('../forced-rollback.mjs')
  const {eventTimeline} = await import('../../src/events.js')
  const {payload} = await import('../packaged.mjs')
  const browser = await chromium.launch({executablePath: process.env.CHROME_BIN || undefined})
  try {
    const page = await browser.newPage({offline: true}), errors = []
    page.on('pageerror', e => errors.push(e.message))
    const assets = new Map(['src/netcode/rollback.js', 'src/events.js', 'src/snapshots.js',
      '.tools/netcode/probe.js'].map(path => ['http://127.0.0.1/' + path, read(path)]))
    await page.route('**/*', route => {
      const body = assets.get(route.request().url())
      if (body) return route.fulfill({body, contentType: 'text/javascript', headers: {'Access-Control-Allow-Origin': '*'}})
      errors.push('unexpected request')
      return route.abort()
    })
    const {wasm, match, fighter, versions} = payload
    await page.evaluate(async ({data, binary}) => {
      window.payload = data
      window.probe = await import('http://127.0.0.1/.tools/netcode/probe.js')
      probe.initSync({module: Uint8Array.fromBase64(binary)})
      window.createRollback = (await import('http://127.0.0.1/src/netcode/rollback.js')).createRollback
    }, {data: {wasm, match, fighter, versions},
      binary: read('.tools/netcode/probe_bg.wasm').toString('base64')})
    const left = delayedMatch(1), right = delayedMatch(2)
    const normal = {trace: readReplay(), limit: left.limit}
    await page.evaluate(verifyBounds, runReplay(normal.trace)[0])
    const oneWay = {...normal, asymmetric: true}
    const startup = {...normal, gaps: {0: left.limit}}
    const otherKits = [['sluice', 'wick'], ['wick', 'sluice']].map(fighters => ({
      limit: left.limit, gaps: {55: 8}, trace: {...normal.trace,
        setup: {...normal.trace.setup, mode: 1, distance: 0, fighters}}
    }))
    const fault = {...normal, trace: structuredClone(normal.trace), capture: 4}
    fault.trace.pairs[fault.capture][1] = 16
    for (const scenario of [normal, startup, oneWay, left, right, ...otherKits, fault]) {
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
      assert.equal(new Set(events.map(e => e.id)).size, events.length)
      const reference = Buffer.from(expected.buffer), stride = fields.length * 4
      const sums = trace.pairs.map((_, t) => checksum(reference.subarray(t * stride, (t + 1) * stride)))
      const {peers, impairedBatches, droppedMessages, stepMs} = await page.evaluate(
        exercise, {...scenario, initial: clean[0]})
      assert.equal(impairedBatches, 2 * Object.keys(scenario.gaps ?? {}).length)
      assert.ok(droppedMessages >= impairedBatches)
      for (const {frames, published, stats, checksums} of peers) {
        const bytes = Buffer.from(frames, 'base64')
        assert.equal(bytes.length, expected.byteLength)
        const actual = new Int32Array(bytes.buffer, bytes.byteOffset, expected.length)
        const first = actual.findIndex((value, i) => value !== expected[i])
        if (first !== -1) assert.fail(JSON.stringify({tick: Math.floor(first / fields.length),
          field: fields[first % fields.length].join('.'), expected: expected[first], actual: actual[first]}))
        assert.deepEqual(checksums, sums)
        assert.deepEqual(published, events)
        if (avertedKO !== undefined) {
          assert.equal(stats.maxDepth, limit)
          assert.ok(stats.stalls > 0)
          assert.equal(published.filter(e => e.kind === 14).length, 1)
        } else if (scenario !== oneWay) assert.ok(stats.pulseChecks > 0)
      }
      if (avertedKO !== undefined) {
        assert.ok(peers.some(p => p.stats.predictedKO))
        assert.equal(clean[avertedKO + 1].state.phase, 1)
        assert.ok(events.some(e => e.tick === avertedKO && e.kind === 8))
      }
      if (scenario === oneWay) assert.ok(peers.every(p => p.stats.stalls > 0))
      if (scenario === startup) {
        assert.ok(peers.every(p => p.stats.stalls === 1))
        assert.ok(peers.some(p => p.stats.maxDepth === limit))
      }
      if (scenario === normal) {
        assert.equal(new Set(clean.map(s => s.state.p.dir)).size, 2)
        assert.deepEqual(trace.pairs[55], [30776, 30776])
        assert.deepEqual(trace.pairs[58], [0, 0])
      }
      if (scenario === fault) {
        // Compare a real confirmed prefix to the original, then prove that
        // the shortest failing prefix reproduces from an independent reset.
        const n = fault.capture + 1
        const cut = t => ({...t, pairs: t.pairs.slice(0, n)})
        const original = cut(normal.trace), altered = cut(trace)
        const report = firstDivergence(original, runReplay(original),
          [clean[0], ...peers[0].prefix], altered)
        assert.equal(report.tick, n - 1)
        assert.equal(report.field, 'cpu.pose')
        const {expected, actual} = report.reproduction
        assert.deepEqual(firstDivergence(expected, runReplay(expected), runReplay(actual), actual), report)
        writeFileSync(resolve(__dirname, '../../.tools/bridge-repro.json'), JSON.stringify(report) + '\n')
        console.log(JSON.stringify({deliberate: report.field, tick: report.tick, prefix: n}))
      }
      console.log(JSON.stringify({fighters: trace.setup.fighters, asymmetric: scenario.asymmetric, fault: scenario.capture, gaps: scenario.gaps ?? {},
        confirmedPerPeer: clean.length - 1,
        eventsPerPeer: events.length, impairedBatches, droppedMessages, stepMs,
        peers: peers.map(p => p.stats)}))
    }
    const copy = await page.evaluate(measureCopies)
    console.log(JSON.stringify({chromium: browser.version(), copy}))
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
}
verify().catch(error => { console.error(error); process.exitCode = 1 })
