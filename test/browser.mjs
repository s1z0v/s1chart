import assert from 'node:assert/strict'
import { WebSocketServer } from 'ws'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
const browser = await chromium.launch()
const server = createServer(async (req, res) => {
  if (req.url === '/check.html')
    return res
      .writeHead(200, { 'Content-Type': 'text/html' })
      .end(
        '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="plot" style="width:100%;height:380px"></div><iframe title="second"></iframe>',
      )
  if (!/^\/(index|src\/[a-z]+)\.js$/.test(req.url)) return res.writeHead(404).end()
  const code = await readFile(new URL('..' + req.url, import.meta.url)).catch(() => null)
  res.writeHead(code ? 200 : 404, { 'Content-Type': 'text/javascript' }).end(code)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const origin = 'http://127.0.0.1:' + server.address().port
const fixture = new WebSocketServer({ server })

const socketUrl = 'ws://127.0.0.1:' + fixture.address().port
let clients = 0
const bar = (time, n = 10, revision = 0) => ({
  time,
  open: n,
  high: n + 2,
  low: n - 1,
  close: n + 1,
  revision,
})
fixture.on('connection', (ws) => {
  const round = ++clients
  const send = (m) => ws.send(JSON.stringify({ symbol: 'FIX', ...m }))
  send({
    type: 'history',
    bars: Array.from({ length: 250 }, (_, i) => bar(i * 60000)).filter(
      (b) => round > 1 || b.time !== 60000,
    ),
  })
  if (round === 1) {
    setTimeout(() => ws.close(), 170)
    return
  }
  for (const value of [bar(120000, 27, 3), bar(120000, 27, 3), bar(120000, 42, 1)])
    send({ type: 'update', value })
})
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 960, height: 760 }, hasTouch: true })
  p.setDefaultTimeout(3500)
  p.on('console', (msg) => console.log(msg.text().slice(0, 200)))
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(origin + '/check.html')
  await p.evaluate(async () => {
    const { createChart } = await import('/index.js')
    const host = document.querySelector('#plot')
    const make = (i) => ({ time: i * 60000, open: 10, high: 14, low: 7, close: 9 })
    const chart = createChart(host, {
      onInspect: (hit) => (window.hit = hit),
      onStatus: (s) => window.states.push(s),
    })
    window.states = []
    chart.setSeries(
      'FIX',
      Array.from({ length: 300 }, (_, i) => make(i)).filter((b) => b.time !== 260 * 60000),
    )
    window.subject = chart
    const frame = document.querySelector('iframe')
    const second = createChart(frame.contentDocument.body)
    second.setSeries('SECOND', [make(0)])
    window.second = second
  })
  const viewport = () => p.evaluate(() => subject.viewport())
  const box = await p.locator('#plot canvas').boundingBox()
  const X = (f) => box.x + f * (box.width - 72),
    Y = box.y + 160
  const initial = await viewport()
  const a = (f) => (f - initial.start) / (initial.end - initial.start)
  await p.mouse.move(X(a(260.5 * 60000)), Y)
  await p.waitForFunction(() => window.hit && hit.bar === null && hit.time === 260 * 60000)
  await p.mouse.move(X(a(262.5 * 60000)), Y)
  await p.waitForFunction(() => window.hit?.bar?.time === 262 * 60000)
  assert.deepEqual(
    await p.evaluate(() => [hit.bar.open, hit.bar.high, hit.bar.low, hit.bar.close]),
    [10, 14, 7, 9],
  )
  console.log('PASS hover exact OHLC and gap')
  await p.mouse.down()
  await p.mouse.move(X(0.87), Y, { steps: 6 })
  await p.mouse.up()
  const past = await viewport()
  assert.ok(!past.follow && past.end < initial.end)
  await p.mouse.move(X(0.4), Y)
  await p.mouse.wheel(0, -120)
  await p.waitForFunction((end) => subject.viewport().end < end, past.end)
  const zoom = await viewport(),
    anchor = (v) => v.start + 0.4 * (v.end - v.start)
  assert.ok(Math.abs(anchor(zoom) - anchor(past)) < 10000)
  await p.evaluate(() => {
    subject.setTimeframe(300000)
    subject.resize(460, 335)
  })
  assert.equal((await viewport()).start, zoom.start)
  await p.evaluate(() => {
    subject.resize()
    subject.setTimeframe(60000)
  })
  await p.setViewportSize({ width: 390, height: 740 })
  await p.waitForFunction(() => document.querySelector('#plot canvas').width === 374)
  await p.touchscreen.tap(168, 180)
  await p.waitForFunction(() => window.hit)
  const dev = await p.context().newCDPSession(p)
  const touch = (type, ...xs) =>
    dev.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: xs.map((x, id) => ({ id, x, y: 178 })),
    })
  const span = async () => {
    const v = await viewport()
    return v.end - v.start
  }
  const old = await span()
  await touch('touchStart', 110, 190)
  await touch('touchMove', 75, 220)
  await touch('touchMove', 50, 240)
  await touch('touchEnd')
  assert.ok((await span()) < old * 0.8)
  const beforeDrag = await viewport()
  await touch('touchStart', 110)
  await touch('touchMove', 160)
  await touch('touchEnd')
  assert.ok((await viewport()).start < beforeDrag.start)
  await p.evaluate(() => subject.live())
  assert.equal((await viewport()).follow, true)
  console.log('PASS drag, zoom anchor, timeframe, resize, tap, two-pointer pinch, release, live')
  await p.evaluate((url) => subject.connect(url), socketUrl)
  await p
    .waitForFunction(() => states.includes('streaming'))
    .catch(async (e) => {
      console.log('debug', clients, errors, await p.evaluate(() => window.states))
      throw e
    })
  await p.evaluate(() => subject.pan(-0.5))
  const held = await viewport()
  await p.waitForFunction(
    () =>
      states.filter((s) => s === 'streaming').length === 2 && subject.inspect(120000)?.open === 27,
  )
  assert.deepEqual(await viewport(), held)
  assert.equal(await p.evaluate(() => subject.inspect(60000).high), 12)
  assert.equal(clients, 2)
  console.log(
    'PASS socket recovery, backfill, duplicate, stale, viewport',
    await p.evaluate(() => states),
  )
  const clean = await p.evaluate(async (url) => {
    subject.destroy()
    subject.destroy()
    if (second.inspect(0).high !== 14) throw Error('iframe side effect')
    second.destroy()
    const { createChart } = await import('/index.js')
    const active = new Set(),
      paints = new Set(),
      timers = new Set(),
      listeners = new Set(),
      sockets = []
    const ro = window.ResizeObserver,
      raf = window.requestAnimationFrame.bind(window),
      caf = window.cancelAnimationFrame.bind(window)
    const delay = window.setTimeout.bind(window),
      cancel = window.clearTimeout.bind(window),
      listen = HTMLCanvasElement.prototype.addEventListener
    const Socket = window.WebSocket
    window.WebSocket = class extends Socket {
      constructor(...a) {
        super(...a)
        sockets.push(this)
      }
    }
    window.ResizeObserver = class extends ro {
      observe(...a) {
        active.add(this)
        super.observe(...a)
      }
      disconnect() {
        active.delete(this)
        super.disconnect()
      }
    }
    window.requestAnimationFrame = (fn) => {
      const n = raf((t) => {
        paints.delete(n)
        fn(t)
      })
      paints.add(n)
      return n
    }
    window.cancelAnimationFrame = (n) => {
      paints.delete(n)
      caf(n)
    }
    window.setTimeout = (fn, ms) => {
      const n = delay(() => {
        timers.delete(n)
        fn()
      }, ms)
      timers.add(n)
      return n
    }
    window.clearTimeout = (n) => {
      timers.delete(n)
      cancel(n)
    }
    HTMLCanvasElement.prototype.addEventListener = function (type, fn, opts) {
      const rec = { fn }
      listeners.add(rec)
      opts.signal?.addEventListener('abort', () => listeners.delete(rec), { once: true })
      listen.call(this, type, fn, opts)
    }
    const host = document.querySelector('#plot')
    const globals = new Set(Object.getOwnPropertyNames(window))
    for (let i = 0; i < 80; i++) {
      const c = createChart(host)
      c.setSeries('FIX')
      c.push({ time: 0, price: 1 })
      if (i === 0) {
        c.connect(url)
        await new Promise((ok) => delay(ok, 70))
      }
      c.destroy()
      c.destroy()
    }
    await new Promise((ok) => delay(ok, 100))
    return [
      active.size,
      paints.size,
      timers.size,
      listeners.size,
      sockets.filter((s) => s.readyState !== 3).length,
      host.childElementCount,
      Object.getOwnPropertyNames(window).filter((k) => !globals.has(k)).length,
    ]
  }, socketUrl)
  assert.deepEqual(clean, [0, 0, 0, 0, 0, 0, 0])
  console.log(
    'PASS 80 double destroys, observer, frames, timers, listeners, sockets, nodes, new globals',
    clean,
  )
  assert.deepEqual(errors, [])
} finally {
  for (const c of fixture.clients) c.terminate()
  fixture.close()
  server.close()
  await browser.close()
}
