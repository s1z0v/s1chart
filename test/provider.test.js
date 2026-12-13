import { EventEmitter } from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import { twelve } from '../demo/provider.js'
import { archive } from '../demo/archive.js'
import { series } from '../src/series.js'

const minute = 60000,
  base = Date.UTC(2026, 0, 1)
const row = (i, high = 99, close = 99) => ({
  time: base + i * minute,
  open: 99,
  low: 99,
  high,
  close,
})
const flush = () => new Promise((done) => setImmediate(done))
async function fixture(t, load = () => []) {
  let socket,
    watch,
    reads = 0,
    closed = 0,
    stopped = 0,
    heartbeats = 0
  class FakeSocket extends EventEmitter {
    constructor() {
      super()
      socket = this
      this.readyState = 1
    }
    send(text) {
      if (JSON.parse(text).action === 'heartbeat') heartbeats++
    }
    terminate() {
      stopped++
    }
  }
  const client = Object.assign(new EventEmitter(), {
    readyState: 1,
    close() {
      this.readyState = 3
      this.emit('close')
    },
  })
  const model = series(minute),
    messages = []
  client.send = (text) => {
    const m = JSON.parse(text)
    messages.push(m)
    if (m.type === 'history') model.history(m.bars)
    else model.push(m.value)
  }
  const join = twelve(
    client,
    '',
    {
      read: async (repair) => (repair ? load(++reads) : [row(0)]),
      watch: (fn) => {
        watch = fn
        return () => closed++
      },
    },
    FakeSocket,
  )
  t.after(() => client.close())
  socket.emit('open')
  const emit = (e) => socket.emit('message', JSON.stringify(e))
  emit({ event: 'subscribe-status', success: [{}] })
  await flush()
  const raw = (timestamp, price) => emit({ event: 'price', symbol: 'BTC/USD', timestamp, price })
  return {
    join,
    raw,
    tick: (s, p) => raw(base / 1000 + s, p),
    watch,
    client,
    socket,
    model,
    messages,
    state: () => ({ reads, closed, stopped, heartbeats }),
  }
}
function clock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: base + 600000 })
  return async (ms) => {
    t.mock.timers.tick(ms)
    await flush()
  }
}
test('Reject invalid price and timestamp types before coercion. Replays do not advance revisions', async (t) => {
  const { raw, tick, messages, model, watch } = await fixture(t)
  watch([row(-1), row(0)])
  assert.equal(messages.at(-1).bars.length, 2)
  const start = messages.length
  tick(1, '100.00')
  tick(1, 100)
  for (const x of [
    null,
    false,
    true,
    '',
    '  ',
    'NaN',
    {},
    [101],
    -1,
    'Infinity',
    '0xFF',
    0,
    1e100,
  ]) {
    raw(x, 111)
    if (x !== 1e100) tick(2, x)
  }
  assert.equal(messages.length, start + 1)
  assert.deepEqual(messages.at(-1).value, { ...row(0, 100, 100), revision: 1 })
  assert.equal(model.at(base).low, 99)
})
test('Late price repairs high on 1m and cached 5m. Stale REST cannot erase it. Valid closed OHLC wins', async (t) => {
  const advance = clock(t)
  const { tick, model, watch, state, messages } = await fixture(t, (n) => [
    row(0, n === 1 ? 101 : 110, 101),
    row(1, 103, 103),
  ])
  tick(1, 100)
  tick(1, 100)
  tick(2, 101)
  tick(61, 102)
  model.timeframe(5 * minute)
  assert.equal(model.at(base).high, 102)
  tick(30, 110)
  assert.equal(model.at(base).high, 110)
  assert.equal(model.at(base).close, 102)
  model.timeframe(minute)
  assert.equal(model.at(base).close, 110)
  await advance(6000)
  assert.equal(model.at(base).high, 110)
  await advance(18000)
  assert.equal(model.at(base).close, 101)
  assert.equal(model.at(base + minute).close, 102)
  const n = messages.length
  tick(30, 110)
  assert.equal(messages.length, n)
  watch([row(0, 101, 101), row(1, 103, 103)])
  assert.equal(model.at(base).high, 110)
  await advance(80000)
  assert.equal(state().reads, 2)
})
test('Unsequenced conflicts retain extrema and converge independently of delivery order', async (t) => {
  const a = await fixture(t),
    b = await fixture(t)
  for (const [f, prices] of [
    [a, [100, 101, 100]],
    [b, [101, 100, 101]],
  ]) {
    f.tick(1, 99.5)
    for (const p of prices) f.tick(4, p)
    assert.equal(f.model.at(base).close, 99.5)
    assert.equal(f.model.at(base).high, 101)
    f.tick(61, 102)
    f.watch([row(0, 110, 100)])
    assert.equal(f.model.at(base).high, 110)
    assert.equal(f.model.at(base).close, 100)
  }
  assert.deepEqual(a.model.at(base), b.model.at(base))
})
test('Missing slots and late bars share three repair requests. Close detaches everything', async (t) => {
  const advance = clock(t)
  const { tick, state, socket, client } = await fixture(t, () => {
    throw Error('offline')
  })
  tick(1, 100)
  tick(180, 106)
  tick(35, 110)
  for (const ms of [6000, 18000, 40000, 60000]) await advance(ms)
  assert.equal(state().reads, 3)
  tick(301, 107)
  socket.emit('error', new Error('lost'))
  const end = state()
  client.close()
  await advance(90000)
  assert.deepEqual(state(), { ...end, reads: 3, closed: 1, stopped: 1 })
})
test('Repair racing a new tick or disconnect is ignored', async (t) => {
  const advance = clock(t)
  let reply
  const { tick, client, model, messages } = await fixture(t, () => new Promise((r) => (reply = r)))
  tick(2, 101)
  tick(61, 102)
  await advance(6000)
  tick(32, 103)
  reply([row(0, 120, 100), row(1)])
  await flush()
  assert.equal(model.at(base).close, 103)
  await advance(18000)
  const n = messages.length
  client.close()
  reply([row(0, 150, 99), row(1)])
  await flush()
  assert.equal(messages.length, n)
})
test('REST rejects malformed rows atomically and reconnect preserves recent prices until confirmed', async (t) => {
  let now = base,
    bad = {},
    values
  const store = archive(
    '',
    async () => ({
      ok: true,
      headers: new Headers({ 'api-credits-left': '1' }),
      json: async () => ({
        meta: { symbol: 'BTC/USD', interval: '1min' },
        values: values ?? [{ ...row(0), datetime: '2026-01-01 00:00:00', ...bad }],
      }),
    }),
    () => now,
  )
  t.after(() => store.close())
  await store.read()
  store.remember({ ...row(0, 110, 105), revision: 3 })
  assert.equal((await store.read())[0].high, 110)
  now += minute
  for (const value of [false, true, '', null, 0, -1, '  ', 'no', [], [99], {}]) {
    bad = { low: value }
    await assert.rejects(store.read())
  }
  bad = { datetime: '2026-02-31 00:00:00' }
  await assert.rejects(store.read())
  assert.equal(store.stats().rows, 1)
  bad = {}
  assert.equal((await store.read())[0].high, 110)
  values = [
    { ...row(0, 110, 101), datetime: '2026-01-01 00:00:00' },
    { ...row(1), datetime: '2026-01-01 00:01:00' },
  ]
  now += minute
  assert.equal((await store.read())[0].close, 101)
})

test('Flat prices keep the socket alive without fabricating OHLC revisions', async (t) => {
  const advance = clock(t)
  const { tick, messages } = await fixture(t)
  for (let s = 1; s < 32; s++) {
    await advance(1000)
    tick(s, 100)
    tick(s, 100)
  }
  const updates = messages.slice(1)
  assert.equal(updates.length, 4)
  assert(updates.every((m) => m.value.revision === 1 && m.value.close === 100))
})

test('Minute timestamps keep liveness separate from price revision. Silence stays silent', async (t) => {
  const advance = clock(t)
  const { tick, messages } = await fixture(t)
  tick(0, 102)
  tick(0, 101)
  const original = messages.at(-1).value,
    count = messages.length
  for (let i = 0; i < 32; i++) {
    await advance(1000)
    tick(0, i % 2 ? 102 : 101)
  }
  assert.equal(messages.length, count + 3)
  for (const msg of messages.slice(count)) assert.deepEqual(msg.value, original)
  await advance(60000)
  assert.equal(messages.length, count + 3)
})
test('A shared subscription snapshots each joiner and stops only on last close', async (t) => {
  const { join, tick, client, state, messages } = await fixture(t)
  tick(1, 112)
  tick(61, 116)
  tick(31, 130)
  const list = []
  const second = Object.assign(new EventEmitter(), {
    readyState: 1,
    send: (s) => list.push(JSON.parse(s)),
  })
  assert.equal(join(second), true)
  assert.equal(list[0].type, 'history')
  assert.deepEqual(
    list[0].bars.map((b) => b.high),
    [130, 116],
  )
  tick(62, 118)
  assert.deepEqual(list.at(-1), messages.at(-1))
  client.close()
  const n = messages.length
  assert.equal(state().stopped, 0)
  tick(63, 117)
  assert.equal(messages.length, n)
  assert.equal(list.at(-1).value.close, 117)
  second.emit('close')
  assert.equal(state().stopped, 1)
  assert.equal(join(client), false)
})
