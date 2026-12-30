// Two independent Chromium processes. Verify reliable invitation control and
// separate unreliable samples over local WebRTC. No GGRS or gameplay steps.
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {readFileSync} = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const {resolve} = require('node:path')
const {setTimeout: sleep} = require('node:timers/promises')
const {chromium} = require('playwright')

const host = '127.0.0.1'
const directory = resolve(__dirname, '../../.tools/netcode')
const wait = {timeout: 10000, polling: 20}
const pageErrors = [0, 0]
let stage = 'loading probe files'

async function listen(server) {
  server.listen(0, host)
  await once(server, 'listening')
  return server.address().port
}

async function waitForServer(child, port) {
  for (let i = 0; i < 50 && child.exitCode === null; i++) {
    try {
      const response = await fetch(`http://${host}:${port}/health`, {signal: AbortSignal.timeout(200)})
      if (response.ok) return
    } catch { /* The child may still be starting. */ }
    await sleep(50)
  }
  throw new Error('signaling unavailable')
}

// One datagram per test tick. The last two bytes carry a little-endian held mask.
function inputs(seat) {
  return [0, seat, 16, 32, 2048, 4096, 8192, 16384, 1024, 0]
    .map((mask, tick) => [seat, tick, mask & 255, mask >> 8])
}

function release(page) {
  return page.evaluate(() => {
    window.peer?.free()
    window.peer = null
  })
}

// Each browser derives its own proposal from Blood. The host knows its one
// remote peer, allocates fresh attempt IDs and bounds decoded control messages.
async function installControl({payload, seat}) {
  const {createHandshake} = await import('/src/netcode/handshake.js')
  const {matchSnapshots} = await import('/src/snapshots.js')
  const module = new WebAssembly.Module(Uint8Array.fromBase64(payload.wasm))
  const size = payload.match.reduce((n, [, kind]) =>
    n + (kind === 'i32' ? 1 : payload.fighter.length), 0)
  const players = ['host', 'guest']
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', {fatal: true})
  window.invite = scenario => {
    const blood = new WebAssembly.Instance(module).exports
    blood.__wasm_call_ctors?.()
    const ptr = blood.blood_alloc(size * 4, 16)
    const data = {...payload, versions: {...payload.versions}}
    if (scenario === 'rejected' && seat === 1) data.versions.data += '-changed'
    const setup = {fighters: ['jin', 'rei'], arts: [1, 1], mode: 1, distance: 0, seed: 29}
    const ids = setup.fighters.map(id => payload.roster.findIndex(f => f.id === id))
    blood.bs_pair(ptr, ...ids, setup.mode, setup.distance)
    blood.bs_arts(ptr, ...setup.arts)
    const {save, compare} = matchSnapshots(data, blood, ptr)
    const initial = save()
    let clock = 0
    const trial = createHandshake({payload: data, initial, setup, players, localId: players[seat],
      session: 'trial-' + scenario, clean: blood.bs_clean,
      now: scenario === 'timeout' ? () => clock : undefined})
    const report = {starts: [], plays: [], largest: 0}
    function handle({status, send, start, play, reason}) {
      report.status = status
      report.reason = reason
      for (const message of send) {
        const bytes = encoder.encode(JSON.stringify(message))
        if (bytes.length > 16384) throw Error('Oversized message')
        report.largest = Math.max(report.largest, bytes.length)
        peer.send(true, bytes)
        if (message.type === 'ready') peer.send(true, bytes)
      }
      if (start) {
        report.starts.push(start)
        handle(trial.submit(seat === 0 ? 16 : 8192))
      }
      if (play) report.plays.push(play)
    }
    handle(trial.begin())
    if (seat === 0 && scenario === 'cancelled') handle(trial.cancel())
    if (seat === 1 && scenario === 'timeout') clock = 10000
    window.pump = () => {
      handle(trial.poll())
      for (const bytes of peer.receive(true)) {
        if (bytes.length > 16384) throw Error('Oversized message')
        const message = JSON.parse(decoder.decode(bytes))
        if (message.from !== players[1 - seat]) throw Error('Wrong player')
        handle(trial.receive(message))
      }
      if (compare(initial, save())) throw Error('Handshake mutated Blood')
      return report
    }
  }
}

async function invitations(both) {
  const evidence = []
  for (const scenario of ['rejected', 'cancelled', 'timeout', 'playing']) {
    stage = 'checking ' + scenario + ' invitation'
    await both(page => page.evaluate(s => invite(s), scenario))
    await both(page => page.waitForFunction(() =>
      !['waiting', 'prepared'].includes(pump().status), null, wait))
    const results = await both(page => page.evaluate(() => pump()))
    for (const [seat, report] of results.entries()) {
      assert.equal(report.status, scenario)
      if (scenario === 'playing') {
        assert.equal(report.starts.length, 1)
        assert.equal(report.starts[0].slot, seat)
        assert.equal(report.starts[0].firstTick, 0)
        assert.deepEqual(report.plays, [{tick: 0, inputs: [16, 8192]}])
      } else {
        assert.match(report.reason, /new invitation/i)
        assert.deepEqual(report.starts, [])
        assert.deepEqual(report.plays, [])
      }
    }
    if (scenario === 'playing')
      assert.deepEqual(results[0].starts[0], {...results[1].starts[0], slot: 0})
    evidence.push({scenario, peers: results.map(r => ({status: r.status,
      starts: r.starts.length, plays: r.plays, largest: r.largest}))})
  }
  return evidence
}

async function main() {
  const {payload} = await import('../packaged.mjs')
  const {match, fighter, versions, roster, wasm} = payload
  const files = new Map([
    ['/', ['text/html', '<!doctype html><title>Transport probe</title>']],
    ['/probe.js', ['text/javascript', readFileSync(resolve(directory, 'probe.js'))]],
    ['/probe_bg.wasm', ['application/wasm', readFileSync(resolve(directory, 'probe_bg.wasm'))]]
  ])
  for (const path of ['src/snapshots.js', 'src/netcode/handshake.js'])
    files.set('/' + path, ['text/javascript', readFileSync(resolve(__dirname, '../..', path))])
  const server = http.createServer((req, res) => {
    const file = files.get(req.url)
    if (!file) return res.writeHead(404).end()
    res.writeHead(200, {'Content-Type': file[0]}).end(file[1])
  })
  const browsers = [], pages = []
  let child, orders, control
  try {
    stage = 'starting local HTTP and Matchbox servers'
    const port = await listen(server)
    // The Matchbox CLI takes a port by value and cannot inherit a listener.
    const reservation = net.createServer()
    const signalPort = await listen(reservation)
    await new Promise(resolve => reservation.close(resolve))
    child = spawn('matchbox_server', [`${host}:${signalPort}`], {stdio: 'ignore'})
    await once(child, 'spawn')
    await waitForServer(child, signalPort)

    stage = 'launching Chromium and loading WebAssembly'
    for (let i = 0; i < 2; i++) {
      const browser = await chromium.launch({executablePath: process.env.CHROME_BIN || undefined})
      browsers.push(browser)
      const page = await browser.newPage()
      pages.push(page)
      page.on('pageerror', () => { pageErrors[i]++ })
      await page.goto(`http://${host}:${port}/`)
      await page.evaluate(async () => {
        const {default: init, TransportProbe} = await import('/probe.js')
        await init()
        window.connect = port => { window.peer = new TransportProbe(port) }
        window.received = []
      })
      await page.evaluate(installControl, {payload: {match, fighter, versions, roster, wasm}, seat: i})
    }
    const both = task => Promise.all(pages.map(task))
    stage = 'joining the two-peer room'
    await both(page => page.evaluate(port => connect(port), signalPort))
    await both(page => page.waitForFunction(() => peer.ready(), null, wait))

    control = await invitations(both)
    stage = 'exchanging inputs'
    await both((page, i) => page.evaluate(packets => {
      for (const packet of packets) peer.send(false, Uint8Array.from(packet))
    }, inputs(i + 1)))
    orders = await both(async (page, i) => {
      const expected = inputs(2 - i)
      await page.waitForFunction(count => {
        for (const packet of peer.receive(false)) received.push([...packet])
        return received.length >= count
      }, expected.length, wait)
      // Drain once more after a bounded window for late duplicates.
      await sleep(100)
      const packets = await page.evaluate(() => {
        for (const packet of peer.receive(false)) received.push([...packet])
        return received
      })
      // The channel is unordered. Compare the complete multiset including seat,
      // tick, length and payload, preserving arrival order for diagnostics.
      assert.deepEqual(packets.toSorted((a, b) => a[1] - b[1]), expected)
      return packets.map(packet => packet[1])
    })

    stage = 'releasing established peers'
    await both(release)
    stage = 'checking unavailable signaling'
    const exit = once(child, 'exit')
    assert(child.kill())
    await exit
    await pages[0].evaluate(port => connect(port), signalPort)
    await pages[0].waitForFunction(() => peer.connection_failed(), null, wait)
    stage = 'releasing the failed peer'
    await release(pages[0])
  } finally {
    // Also release any probe left by an earlier failure.
    await Promise.allSettled(pages.map(release))
    if (child?.exitCode === null && !child.signalCode) child.kill()
    await Promise.allSettled(browsers.map(browser => browser.close()))
    server.close()
  }
  stage = 'checking for uncaught page errors'
  assert.deepEqual(pageErrors, [0, 0])
  console.log(JSON.stringify({transport: 'Matchbox WebRTC', chromium: browsers[0].version(),
    processes: 2, control, receivedTicks: orders, unavailable: 'ConnectionFailed', pageErrors}))
}

// Browser errors and signaling logs can contain connection details.
main().catch(error => {
  const kind = ['TimeoutError', 'AssertionError'].includes(error.name) ? error.name : 'Error'
  console.error(`Transport probe failed while ${stage} (${kind}). Page errors: ${pageErrors}.`)
  process.exitCode = 1
})
