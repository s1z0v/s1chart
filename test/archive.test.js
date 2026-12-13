import test from 'node:test'
import assert from 'node:assert/strict'
import { archive } from '../demo/archive.js'
test('Shared history load, fast reconnect, incremental refresh and invalid provider data', async () => {
  let now = 6e8,
    bad = false
  const requests = []
  const store = archive(
    'mock',
    async (url) => {
      requests.push(+url.searchParams.get('outputsize'))
      return {
        ok: true,
        headers: new Headers({ 'api-credits-left': '1' }),
        json: async () => ({
          meta: { symbol: 'BTC/USD', interval: '1min' },
          values: [
            {
              datetime: new Date(now).toISOString().slice(0, 19),
              open: 2,
              low: bad ? 10 : 1,
              high: 3,
              close: 2,
            },
          ],
        }),
      }
    },
    () => now,
  )
  try {
    await Promise.all([store.read(), store.read(), store.read()])
    await store.read()
    assert.deepEqual(requests, [5000])
    now += 60000
    assert.equal((await store.read()).length, 2)
    assert.deepEqual(requests, [5000, 3])
    bad = true
    now += 60000
    await assert.rejects(store.read())
    assert.equal(store.stats().rows, 2)
  } finally {
    store.close()
  }
})

import { EventEmitter } from 'node:events'
import { twelve } from '../demo/provider.js'
test('REST tail behind live: only genuine missing bars are repaired, disconnect stops retries', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const client = new EventEmitter(),
    received = []
  let upstream,
    reads = 0
  class MockSocket extends EventEmitter {
    constructor() {
      super()
      upstream = this
    }
    terminate() {}
    deliver(event) {
      this.emit('message', JSON.stringify(event))
    }
  }
  client.readyState = 1
  client.send = (data) => received.push(JSON.parse(data))
  const bar = (time) => ({ time, open: 1, close: 2, high: 3, low: 1 })
  twelve(
    client,
    'test',
    {
      watch: () => () => {},
      read: async (repair) => {
        reads++
        return repair ? [bar(0), bar(60000), bar(120000)] : [bar(0)]
      },
    },
    MockSocket,
  )
  upstream.deliver({ event: 'subscribe-status', success: [{}] })
  await Promise.resolve()
  upstream.deliver({ event: 'price', symbol: 'BTC/USD', timestamp: 120, price: 7 })
  assert.deepEqual(
    received.slice(1).map((m) => m.value.time),
    [120000],
  )
  t.mock.timers.tick(6000)
  await Promise.resolve()
  assert.deepEqual(
    received.slice(1).map((m) => [m.value.time, m.value.close]),
    [
      [120000, 7],
      [60000, 2],
    ],
  )
  upstream.deliver({ event: 'price', symbol: 'BTC/USD', timestamp: 300, price: 7 })
  client.emit('close')
  t.mock.timers.tick(90000)
  assert.equal(reads, 2)
})
test('A fast reconnect across the minute boundary refreshes only the tail', async () => {
  let now = 59900
  const requests = []
  const store = archive(
    'mock',
    async (u) => {
      requests.push(Number(u.searchParams.get('outputsize')))
      return {
        ok: true,
        headers: new Headers({ 'api-credits-left': '1' }),
        json: async () => ({
          meta: { symbol: 'BTC/USD', interval: '1min' },
          values: [{ datetime: '1970-01-01 00:00:00', open: 1, high: 1, low: 1, close: 1 }],
        }),
      }
    },
    () => now,
  )
  try {
    await store.read()
    now += 200
    await store.read()
    assert.deepEqual(requests, [5000, 4])
  } finally {
    store.close()
  }
})
