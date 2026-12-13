import test from 'node:test'
import assert from 'node:assert/strict'
import { elapsed } from '../demo/analog.js'
test('Match age uses elapsed minutes, UTC day lengths and full weeks', () => {
  const t = Date.UTC(2026, 9, 28, 10, 45)
  for (const [minutes, label] of [
    [-1, 'Oct 28'],
    [0, 'just now'],
    [1, '1 minute ago'],
    [59, '59 minutes ago'],
    [60, '1 hour ago'],
    [1439, '23 hours ago'],
    [1440, '1 day ago'],
    [2880, '2 days ago'],
    [7200, '5 days ago'],
    [10079, '6 days ago'],
    [10080, '1 week ago'],
    [46 * 1440, '6 weeks ago'],
  ]) {
    assert.equal(elapsed(t, t + minutes * 60000), label)
  }
})
import { shortDate, fullTime } from '../src/render.js'
test('Brief labels and disclosures use the same day at UTC midnight', () => {
  const t = Date.UTC(2027, 0, 1)
  assert.equal(shortDate(t - 1), 'Dec 31')
  assert.equal(shortDate(t), 'Jan 1')
  assert.equal(fullTime(Date.UTC(2026, 8, 2, 1, 5)), 'Sep 2, 2026 · 01:05 UTC')
})

import { findSketches } from '../demo/worker.js'
test('Sketch pages count disjoint shapes before cutoff and ignore the continuation', () => {
  const query = [0, 1, 0, 1, 0, 1],
    step = 60000
  const pairs = Float64Array.from(
    Array.from({ length: 31 }, (_, i) => [i * step, 100 + (i % 2)]).flat(),
  )
  const scan = (cutoff = 30 * step) => findSketches({ step, pairs, cutoff }, query)
  assert.deepEqual(
    scan().map((x) => x.time / step),
    [24, 18, 12, 6, 0],
  )
  pairs[61] = -5000
  assert.equal(scan()[0].score, 1)
  assert.equal(scan(12 * step).length, 2)
  pairs[7] = NaN
  assert.equal(scan(12 * step).length, 1)
  pairs[16] += step
  assert.equal(scan(12 * step).length, 0)
  assert.deepEqual(findSketches({ step, pairs: new Float64Array(), cutoff: 0 }, query), [])
})
