import test from 'node:test'
import assert from 'node:assert/strict'
import { stream } from '../src/socket.js'
import { series } from '../src/series.js'

function setup(t, callback = () => {}) {
  const events = [],
    clients = [],
    m = series(1)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const original = globalThis.WebSocket
  globalThis.WebSocket = class {
    static OPEN = 1
    static CLOSING = 2
    readyState = 1
    constructor() {
      clients.push(this)
    }
    close() {
      this.readyState = 2
    } // deliberately never emit close
    sendFrame(data) {
      this.onmessage?.({ data: JSON.stringify(data) })
    }
  }
  const session = stream(
    'ws://localhost',
    (msg) => {
      if (msg.type === 'history') m.history(msg.bars)
      else m.push(msg.value)
    },
    (s) => {
      events.push(s)
      callback(s, session)
    },
  )
  t.after(() => {
    session.close()
    globalThis.WebSocket = original
  })
  session.open()
  return { clients, events, session, m, tick: (ms) => t.mock.timers.tick(ms) }
}
const initial = { type: 'history', bars: [{ time: 0, low: 1, high: 3, open: 2, close: 2 }] }
test('Reject a malformed snapshot without erasing the previous history', (t) => {
  const { clients, m, events, tick } = setup(t)
  clients[0].sendFrame(initial)
  clients[0].sendFrame({ type: 'history', bars: '' })
  assert.equal(m.at(0).close, 2)
  assert.deepEqual(events, ['connecting', 'streaming', 'invalid', 'reconnecting'])
  assert.throws(() => m.history(''))
  assert.equal(m.at(0).close, 2)
  tick(500)
  clients[1].sendFrame({ type: 'history', bars: [] })
  assert.equal(m.at(0), null)
})
test('Timeout does not wait for a stalled peer, stale handlers cannot affect a replacement', (t) => {
  const { clients, tick, m, events } = setup(t)
  clients[0].sendFrame(initial)
  const stale = clients[0].onmessage,
    lateClose = clients[0].onclose
  tick(24999)
  assert.equal(events.at(-1), 'streaming')
  tick(1)
  assert.equal(events.at(-1), 'reconnecting')
  tick(500)
  clients[1].sendFrame(initial)
  stale({ data: JSON.stringify({ type: 'history', bars: [] }) })
  lateClose()
  tick(1000)
  assert.equal(clients.length, 2)
  assert.equal(m.at(0).close, 2)
  assert.equal(events.at(-1), 'streaming')
})
test('Retry delay caps at 10 s, a snapshot resets it, disconnect cancels pending attempts', (t) => {
  const { clients, tick, session } = setup(t)
  for (const ms of [500, 1000, 2000, 4000, 8000, 10000, 10000, 500]) {
    const n = clients.length
    if (n === 8) clients.at(-1).sendFrame(initial)
    clients.at(-1).onerror()
    tick(ms - 1)
    assert.equal(clients.length, n)
    tick(1)
    assert.equal(clients.length, n + 1)
  }
  clients.at(-1).onclose()
  session.close()
  tick(60000)
  assert.equal(clients.length, 9)
})
test('A status handler can stop at any point without a late reconnect', (t) => {
  const { clients, tick, events } = setup(t, (s, conn) => {
    if (s === 'streaming') conn.close()
  })
  clients[0].sendFrame(initial)
  tick(90000)
  assert.deepEqual(events, ['connecting', 'streaming'])
  assert.equal(clients[0].onmessage, null)
  assert.equal(clients.length, 1)
})
