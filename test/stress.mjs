import assert from 'node:assert/strict'
import { series } from '../src/series.js'
import { project, glyphs, invalidateBlocks } from '../src/scale.js'
const M = 60000
for (const size of [100000, 1000000]) {
  const make = (i, revision = 0) => ({
    time: i * M,
    open: 5,
    high: 8 + Math.sin(i * 0.7) + revision,
    low: 1 + Math.cos(i * 0.2),
    close: 4,
    revision,
  })
  const model = series(M, size)
  const initial = Array.from({ length: size }, (_, i) => make(i))
  const t = performance.now()
  model.history(initial)
  const load = performance.now() - t
  initial.length = 0
  const cache = [],
    samples = [[], []]
  function snapshot(i, use) {
    const rows = model.data,
      view = { start: i * 31001, end: size * M - 13 * i }
    const t = performance.now(),
      p = project(rows, M, view, 1120, 620, use ? cache : undefined)
    const drawing = []
    glyphs(rows, M, p, (x, b) => drawing.push(x, b.open, b.high, b.low, b.close))
    if (i >= 5) samples[use].push(performance.now() - t)
    return [p.min, p.max, drawing]
  }
  for (let i = 0; i < 26; i++) {
    if (i === 10) {
      const correction = make(Math.floor(size / 2), 20)
      assert.equal(model.push(correction), 'replace')
      assert.equal(model.push(correction), 'unchanged')
      assert.equal(model.push({ ...correction, revision: 1 }), 'stale')
      invalidateBlocks(cache, model.data, correction.time)
    }
    assert.deepEqual(snapshot(i, i % 2), snapshot(i, 1 - (i % 2)))
  }
  const begin = performance.now()
  for (let i = 0; i < 100000; i++) assert.equal(model.push(make(size - 1, i + 1)), 'replace')
  const updates = performance.now() - begin
  assert.equal(model.push(make(size)), 'append')
  assert.equal(model.data.length, size)
  assert.equal(model.data[0].time, M)
  invalidateBlocks(cache, model.data)
  assert.deepEqual(snapshot(1, 1), snapshot(1, 0))
  const [full, blocks] = samples.map((a) => a.sort((a, b) => a - b)[10])
  console.log(JSON.stringify({ size, load, updates, full, blocks, comparisons: 27 }))
}
