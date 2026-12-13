import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { fixture, frame, commands } from './wire.js'

const host = '127.0.0.1:8794'
const clients = new Map()
const assets = [
  '/',
  '/app.js',
  '/style.css',
  '/suite.js',
  '/wire.js',
  '/index.js',
  '/src/render.js',
  '/src/input.js',
  '/src/scale.js',
  '/src/series.js',
  '/src/socket.js',
]
function route(path) {
  if (path === '/') return 'index.html'
  return path.startsWith('/src/') || path === '/index.js' ? '../..' + path : '.' + path
}
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.headers.host !== host) return res.writeHead(403).end()
  try {
    const path = req.url
    if (req.method === 'GET' && assets.includes(path)) {
      const data = await readFile(new URL(route(path), import.meta.url))
      res.setHeader(
        'Content-Type',
        (path === '/' ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript') +
          '; charset=utf-8',
      )
      return res.end(data)
    }
    if (req.method !== 'POST' || req.headers.origin !== 'http://' + host)
      return res.writeHead(403).end()
    res.setHeader('Content-Type', 'application/json')
    if (path === '/start') {
      if (clients.size >= 60) return res.writeHead(429).end()
      const id = randomUUID()
      clients.set(id, { n: 0, sent: 0, last: Date.now(), ws: null })
      return res.end(JSON.stringify({ id }))
    }
    const [, id, action] = path.split('/'),
      c = clients.get(id)
    if (!c) return res.writeHead(404).end()
    c.last = Date.now()
    if (action === 'end') {
      clients.delete(id)
      c.ws?.terminate()
    } else if (action === 'cut') c.ws.terminate()
    else if (action !== 'stats') {
      if (!Object.hasOwn(commands, action) || c.ws?.readyState !== 1)
        return res.writeHead(409).end()
      for (const item of commands[action]()) c.send(item)
    }
    res.end(JSON.stringify({ connections: c.n, sent: c.sent, open: c.ws?.readyState === 1 }))
  } catch {
    res.writeHead(400).end()
  }
})
const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 })
server.on('upgrade', (req, socket, head) => {
  const c = clients.get(req.url.slice(1))
  if (
    req.headers.host !== host ||
    req.headers.origin !== 'http://' + host ||
    !c ||
    c.ws?.readyState === 1
  )
    return socket.destroy()
  sockets.handleUpgrade(req, socket, head, (ws) => {
    c.ws = ws
    c.n++
    c.last = Date.now()
    ws.on('error', () => ws.terminate())
    c.send = (value) => {
      ws.send(typeof value === 'string' ? value : JSON.stringify(value))
      c.sent++
    }
    if (c.n === 1) c.send(frame(fixture()))
    // Subsequent sockets deliberately wait for an explicit replay command.
  })
})
setInterval(() => {
  for (const [id, c] of clients)
    if (Date.now() - c.last > 120000) {
      clients.delete(id)
      c.ws?.terminate()
    }
}, 30000).unref()
server.listen(8794, '127.0.0.1', () => console.log('http://' + host + '/'))
