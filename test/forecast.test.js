import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { createForecast } from '../demo/forecast.js'

const origin = 'https://chart.example'
async function fixture(t, worker) {
  async function listen(handle) {
    const server = createServer(handle).listen(0, '127.0.0.1')
    t.after(() => server.close())
    await once(server, 'listening')
    return server.address().port
  }
  const port = await listen(createForecast(origin, await listen(worker)))
  return (body, source = origin, type = 'application/json') =>
    fetch('http://127.0.0.1:' + port + '/forecast', {
      method: 'POST',
      headers: { origin: source, 'content-type': type },
      body,
    })
}

test('Only bounded, same-origin JSON requests reach the forecast worker', async (t) => {
  let calls = 0
  const post = await fixture(t, (_, res) => {
    calls++
    res.end()
  })
  assert.equal((await post('{}', 'https://other.example')).status, 403)
  assert.equal((await post('{}', origin, 'text/plain')).status, 415)
  assert.equal((await post('x'.repeat(65537))).status, 413)
  assert.equal(calls, 0)
})

test('Share identical forecasts, reject concurrent different work and reuse a success', async (t) => {
  let calls = 0
  const started = Promise.withResolvers()
  const post = await fixture(t, (req, res) => {
    calls++
    assert.equal(req.headers.origin, origin)
    assert.equal(req.url, '/forecast')
    req.resume()
    started.resolve(res)
  })
  const first = post('{"start":0}')
  const reply = await started.promise
  const second = post('{"start":0}')
  const busy = await post('{"start":60000}')
  assert.equal(busy.status, 429)
  assert.equal(busy.headers.get('retry-after'), '3')
  const data = { model: 'Kronos-base', paths: Array.from({ length: 24 }, () => Array(12).fill(1)) }
  reply.end(JSON.stringify(data))
  for (const response of [await first, await second, await post('{"start":0}')]) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), data)
  }
  assert.equal(calls, 1)
})

test('Invalid worker replies cannot poison the result cache', async (t) => {
  let calls = 0
  const post = await fixture(t, (_, res) => {
    if (++calls === 1) res.end('invalid')
    else res.writeHead(400).end()
  })
  assert.equal((await post('{}')).status, 503)
  await new Promise((resolve) => setTimeout(resolve, 1050))
  assert.equal((await post('{}')).status, 400)
  assert.equal(calls, 2)
})
