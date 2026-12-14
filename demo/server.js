import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createForecast } from './forecast.js'
import { archive } from './archive.js'
import { twelve } from './provider.js'
import { createInterface } from 'node:readline'
import { WebSocketServer } from 'ws'

let key = process.env.TWELVE_DATA_KEY
if (process.argv.includes('--stdin-key')) {
  const input = createInterface({ input: process.stdin, terminal: false })
  key = await new Promise((resolve) => input.once('line', resolve))
  input.close()
}
const port = Number(process.env.MARKET_CHART_PORT || 8792)
const address = '127.0.0.1:' + port
const publicOrigin = process.env.S1_CHART_ORIGIN
if (
  publicOrigin &&
  (new URL(publicOrigin).origin !== publicOrigin || !publicOrigin.startsWith('https://'))
)
  throw Error('Expected an HTTPS origin without a trailing slash')
const origin = publicOrigin || 'http://' + address
const host = new URL(origin).host
const forecast = createForecast(origin)
const store = key ? archive(key, fetch, Date.now, publicOrigin ? 20000 : 100000) : null
const files = new Set([
  'index.js',
  'src/series.js',
  'src/scale.js',
  'src/input.js',
  'src/render.js',
  'src/socket.js',
  'examples/basic.html',
  'examples/multi-chart.html',
  'examples/selected.html',
  'demo/index.html',
  'demo/app.js',
  'demo/agent.js',
  'examples/harness.html',
  'examples/checks.js',
  'demo/analog.js',
  'demo/worker.js',
  'src/analog.js',
])
const server = createServer(async (req, res) => {
  if (req.headers.host !== host) return res.writeHead(403).end()
  if (req.url === '/forecast') return forecast(req, res)
  if (!publicOrigin && req.url === '/cache-info')
    return res
      .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(store?.stats() || {}))
  const file = req.url === '/' || req.url === '/live' ? 'demo/index.html' : req.url.slice(1)
  if (!files.has(file)) return res.writeHead(404).end()
  const type = file.endsWith('.js') ? 'text/javascript' : 'text/html'
  try {
    const data = await readFile(new URL('../' + file, import.meta.url))
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(data)
  } catch {
    res.writeHead(404).end()
  }
})
const clientHub = new WebSocketServer({
  server,
  maxPayload: 256,
  verifyClient: ({ origin: source, req }) =>
    req.headers.host === host &&
    ((!source && !publicOrigin) || source === origin) &&
    (['/feed', '/twelve'].includes(req.url) || /^\/feed\/[ABCD]$/.test(req.url)),
})
const symbol = 'TEST/USD'
const base = 60000
const start = Date.UTC(2026, 11, 13, 9) - (20000 - 720) * base
const price = (i) =>
  124 +
  Math.sin(i / 17) * 2.3 +
  Math.cos(i / 8) * 0.8 +
  Math.sin(i * 17) * 0.29 +
  Math.sin(i / 2.9) * 0.63 +
  0.035 * (i % 135)
function candle(i, revision = 0) {
  const close = price(i) + Math.sin(revision * 0.73) * 0.34,
    open = price(i - 1)
  return {
    time: start + i * base,
    open,
    high: Math.max(open, close) + 0.1 + 0.32 * Math.abs(Math.sin(i)),
    low: Math.min(open, close) - 0.15 - 0.39 * Math.abs(Math.cos(i)),
    close,
    revision,
  }
}
const epoch = Date.now()
let joinFeed
clientHub.on('connection', (ws, req) => {
  ws.on('error', () => ws.terminate())
  if (req.url === '/twelve') {
    if (!key) return ws.close(1008, 'No server key')
    if (!joinFeed?.(ws)) joinFeed = twelve(ws, key, store)
    return
  }
  // Independent synthetic series for the multi-chart example. No upstream connection.
  const slot = req.url.slice('/feed/'.length)
  const seed = slot ? slot.charCodeAt(0) - 64 : 0
  const sample = (i, rev) => {
    if (!seed) return candle(i, rev)
    const row = candle(i + 251 * seed, rev)
    row.time = start + i * base
    for (const field of ['open', 'high', 'low', 'close']) row[field] = row[field] * seed + seed * 30
    return row
  }
  const elapsed = () => Math.floor((Date.now() - epoch) / 1000)
  const at = elapsed(),
    i = 20000 + Math.floor(at / 10)
  const send = (frame) => {
    if (ws.readyState === 1)
      ws.send(JSON.stringify({ symbol: slot ? slot + '/USD' : symbol, ...frame }))
  }
  const size = slot ? 2400 : 20000
  const bars = Array.from({ length: size }, (_, j) => sample(i - size + j, 9)).filter(
    (b) => b.time !== start + 19769 * base,
  )
  bars.push(sample(i, at % 10))
  send({ type: 'history', bars })
  const timer = setInterval(() => {
    const sec = elapsed(),
      n = 20000 + Math.floor(sec / 10),
      t = sec % 10
    const frame = { type: 'update', value: sample(n, t) }
    send(frame)
    if (t === 3) send(frame)
    if (t === 6) send({ type: 'update', value: sample(n, 2) })
  }, 1000)
  ws.on('close', () => clearInterval(timer))
})
server.on('close', () => store?.close())
server.listen(port, '127.0.0.1', () => console.log('Demo http://' + address))
