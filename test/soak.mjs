import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const rounds = Number(process.env.ROUNDS || 40)
assert(Number.isSafeInteger(rounds) && rounds >= 4)
const server = createServer(async (req, res) => {
  if (req.url === '/')
    return res.end('<!doctype html><main style="width:850px;height:350px"></main>')
  if (!/^\/(index|src\/[a-z]+)\.js$/.test(req.url)) return res.writeHead(404).end()
  res.setHeader('Content-Type', 'text/javascript')
  res.end(await readFile(new URL('..' + req.url, import.meta.url)))
})
const ws = new WebSocketServer({ server })
let connections = 0,
  updates = 0
const offset = (s) => (s === 'A' ? 100 : 1000)
const row = (p, i, r = 0) => ({
  time: i * 60000,
  open: p,
  high: p + 8,
  low: p - 2,
  close: p + (r % 7),
  revision: r,
})
const payloads = new Map(
  ['A', 'B'].map((symbol) => [
    symbol,
    JSON.stringify({
      symbol,
      type: 'history',
      bars: Array.from({ length: 10000 }, (_, i) => row(offset(symbol), i)),
    }),
  ]),
)
ws.on('connection', (socket, req) => {
  const symbol = req.url.slice(1)
  if (!payloads.has(symbol)) return socket.terminate()
  connections++
  socket.on('error', () => socket.terminate())
  socket.send(payloads.get(symbol))
  let rev = 0
  const timer = setInterval(() => {
    if (socket.readyState !== 1) return
    const send = (r) => {
      socket.send(JSON.stringify({ symbol, type: 'update', value: row(offset(symbol), 9999, r) }))
      updates++
    }
    for (let i = 0; i < 20; i++) send(++rev)
    send(rev)
    send(rev - 1)
  }, 250)
  socket.once('close', () => clearInterval(timer))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const browser = await chromium.launch()
try {
  const p = await browser.newPage(),
    cdp = await p.context().newCDPSession(p),
    errors = [],
    stats = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('http://127.0.0.1:' + server.address().port)
  const run = await p.evaluateHandle(async () => {
    const { createChart } = await import('/index.js')
    const host = document.querySelector('main')
    const keys = (o) => Object.keys(o).sort().join()
    const globals = keys(window),
      hostKeys = keys(host),
      canvasKeys = keys(document.createElement('canvas'))
    let ready = 0,
      retries = 0,
      invalid = 0,
      symbol
    const chart = createChart(host, {
      onStatus(s) {
        if (s === 'streaming') ready++
        if (s === 'reconnecting') retries++
        if (s === 'invalid') invalid++
      },
    })
    return {
      change(i) {
        symbol = i % 4 < 2 ? 'A' : 'B'
        chart.setSeries(symbol)
        chart.setTimeframe(60000 * [1, 5, 15][i % 3])
        chart.setPerformance({ predictiveNavigation: !!(i % 2) })
        chart.connect('ws://' + location.host + '/' + symbol)
      },
      state() {
        const c = host.firstChild,
          b = chart.inspect(9999 * 60000)
        return {
          ready,
          retries,
          invalid,
          symbol,
          actual: chart.viewport().symbol,
          open: b?.open,
          clean:
            keys(window) === globals &&
            keys(host) === hostKeys &&
            keys(c) === canvasKeys &&
            !host.textContent &&
            !host.querySelector('[data-series],[data-bars],[data-history]'),
        }
      },
      end() {
        chart.destroy()
        chart.destroy()
        return host.childElementCount
      },
    }
  })
  const sample = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    return { bytes: usedSize, ...(await cdp.send('Memory.getDOMCounters')) }
  }
  const start = Date.now()
  let state
  for (let i = 0; i <= rounds; i++) {
    if (i % 2 === 0) await run.evaluate((r, i) => r.change(i), i)
    else {
      assert.equal(ws.clients.size, 1)
      for (const s of ws.clients) s.terminate()
    }
    await p.waitForFunction(
      ({ r, n }) => r.state().ready === n,
      { r: run, n: i + 1 },
      { timeout: 7000 },
    )
    await new Promise((ok) => setTimeout(ok, Math.max(700, start + 3000 * (i + 1) - Date.now())))
    state = await run.evaluate((r) => r.state())
    assert.equal(state.open, offset(state.symbol))
    assert.equal(state.actual, state.symbol)
    assert.equal(state.invalid, 0)
    assert.equal(state.retries, Math.ceil(i / 2))
    assert.ok(state.clean)
    assert.equal(ws.clients.size, 1)
    const item = { i, ms: Date.now() - start, ...(await sample()) }
    stats.push(item)
    if (i % 5 === 0)
      console.log(
        JSON.stringify({
          ...item,
          connections,
          updates,
          retries: state.retries,
          symbol: state.symbol,
        }),
      )
  }
  assert.equal(await run.evaluate((r) => r.end()), 0)
  await run.dispose()
  await new Promise((ok) => setTimeout(ok, 750))
  assert.equal(ws.clients.size, 0)
  assert.equal(connections, rounds + 1)
  assert.deepEqual(errors, [])
  const report = {
    browser: browser.version(),
    rounds,
    elapsed: Date.now() - start,
    connections,
    updates,
    state,
    stats,
    after: await sample(),
    errors,
  }
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2))
  console.log('PASS', connections, updates, state, report.after)
} finally {
  for (const s of ws.clients) s.terminate()
  ws.close()
  server.close()
  await browser.close()
}
