// Two independent Chromium processes, local signaling and raw WebRTC test inputs.
// No game state, prediction, GGRS protocol or remote route is under test here.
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

async function main() {
  const files = new Map([
    ['/', ['text/html', '<!doctype html><title>Transport probe</title>']],
    ['/probe.js', ['text/javascript', readFileSync(resolve(directory, 'probe.js'))]],
    ['/probe_bg.wasm', ['application/wasm', readFileSync(resolve(directory, 'probe_bg.wasm'))]]
  ])
  const server = http.createServer((req, res) => {
    const file = files.get(req.url)
    if (!file) return res.writeHead(404).end()
    res.writeHead(200, {'Content-Type': file[0]}).end(file[1])
  })
  const browsers = [], pages = []
  let child, orders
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
    }
    const both = task => Promise.all(pages.map(task))
    stage = 'joining the two-peer room'
    await both(page => page.evaluate(port => connect(port), signalPort))
    await both(page => page.waitForFunction(() => peer.ready(), null, wait))

    stage = 'exchanging inputs'
    await both((page, i) => page.evaluate(packets => {
      for (const packet of packets) peer.send(Uint8Array.from(packet))
    }, inputs(i + 1)))
    orders = await both(async (page, i) => {
      const expected = inputs(2 - i)
      await page.waitForFunction(count => {
        for (const packet of peer.receive()) received.push([...packet])
        return received.length >= count
      }, expected.length, wait)
      // Drain once more after a bounded window for late duplicates.
      await sleep(100)
      const packets = await page.evaluate(() => {
        for (const packet of peer.receive()) received.push([...packet])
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
    processes: 2, receivedTicks: orders, unavailable: 'ConnectionFailed', pageErrors}))
}

// Browser errors and signaling logs can contain connection details.
main().catch(error => {
  const kind = ['TimeoutError', 'AssertionError'].includes(error.name) ? error.name : 'Error'
  console.error(`Transport probe failed while ${stage} (${kind}). Page errors: ${pageErrors}.`)
  process.exitCode = 1
})
