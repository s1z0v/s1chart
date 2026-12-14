import { createRequire } from 'node:module'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const url = new URL('/', process.env.DEMO_URL || 'http://127.0.0.1:8792/').href
import assert from 'node:assert/strict'
const browser = await pw.chromium.launch()
try {
  const p = await browser.newPage()
  p.setDefaultTimeout(9500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const t = Date.now() - (Date.now() % 60000)
  await p.route('https://data-api.binance.vision/**', (r) =>
    r.fulfill({
      json: Array.from({ length: 140 }, (_, i) => [
        t + (i - 139) * 60000,
        '101',
        '102',
        '99',
        '100',
        '0',
        0,
        0,
        2,
      ]),
    }),
  )
  let count = 0,
    ws
  await p.routeWebSocket('wss://data-stream.binance.vision/**', (r) => {
    count++
    ws = r
  })
  const tick = (n, c, symbol = 'BTCUSDT') =>
    ws.send(
      JSON.stringify({
        s: symbol,
        e: 'kline',
        k: { s: symbol, t, i: '1m', o: '101', l: '99', h: '200', c: String(c), n },
      }),
    )
  await p.goto(url)
  const wait = (price) =>
    p.waitForFunction((v) => Number(document.getElementById('price').textContent) === v, price)
  await wait(100)
  tick(4, 120)
  await wait(120)
  tick(3, 118)
  tick(4, 120)
  tick(10, 140, 'BTCUSD')
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  assert.equal(Number(await p.innerText('#price')), 120)
  await ws.close()
  await p.waitForSelector('#status[data-ok=false]')
  const until = Date.now() + 7500
  while (count < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
  assert.equal(count, 2)
  tick(5, 130)
  await wait(130)
  await p.waitForSelector('#status[data-ok=true]')
  assert.deepEqual(errors, [])
  console.log('PASS stale REST and socket events, duplicate, foreign pair, reconnect')
  const offline = await browser.newPage({ viewport: { width: 320, height: 640 } })
  await offline.route('https://data-api.binance.vision/**', (r) => r.abort())
  await offline.routeWebSocket('wss://data-stream.binance.vision/**', (r) => r.close())
  await offline.goto(url)
  await offline.waitForSelector('a[href="/live"]:visible', { timeout: 6500 })
  assert.equal(await offline.locator('#status').getAttribute('data-ok'), 'false')
  assert.equal(await offline.textContent('h1'), 'BTC / USDT')
  console.log(
    'PASS blocked spot shows explicit BTC/USD option, no false live status, width',
    await offline.evaluate(() => document.documentElement.scrollWidth),
  )
} finally {
  await browser.close()
}
