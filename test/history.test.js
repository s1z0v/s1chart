import test from 'node:test'
import assert from 'node:assert/strict'
import { series } from '../src/series.js'
import * as full from '../index.js'
import * as compact from '../dist/s1-chart.min.js'
const row = (time, high = 21, revision = 0) => ({
  time,
  open: 15,
  low: 10,
  close: 16,
  high,
  revision,
})
const seconds = { timeUnit: 's' }
test('ES modules export the same names and have no startup DOM dependency', () => {
  assert.deepEqual(Object.keys(compact), Object.keys(full))
  assert.equal(typeof compact.createChart, 'function')
})
test('Ordered seconds, capacity, unretained validation, cache reset and later ms edits', () => {
  const m = series(60000, 3)
  const list = [row(0), row(60, 30), row(120), row(180)]
  m.history(list, seconds)
  assert.deepEqual(
    m.data.map((b) => b.time),
    [60000, 120000, 180000],
  )
  list[1].high = 31
  assert.equal(m.at(60000).high, 30)
  m.timeframe(300000)
  assert.equal(m.at(0).high, 30)
  const before = m.data
  for (const invalid of [
    row(0, 5),
    row(-60),
    row('0'),
    row(0.123),
    row(null),
    row(1),
    row(0, 20, -1),
  ]) {
    assert.throws(() => m.history([invalid, ...list.slice(1)], seconds))
    assert.equal(m.data, before)
  }
  m.history(list, seconds)
  assert.equal(m.at(0).high, 31)
  assert.equal(m.push(row(60000, 34, 1)), 'replace')
  assert.equal(m.at(0).high, 34)
  m.timeframe(60000)
  assert.equal(m.at(60000).high, 34)
  assert.throws(() => m.history([row(60)]))
  assert.throws(() => m.history([row(8000000000040)], seconds))
  assert.throws(() => m.history([], { timeUnit: 'auto' }))
  assert.throws(() => m.history([], { timeUnit: null }))
  assert.equal(m.at(60000).high, 34)
  m.history([row(60000)])
  assert.equal(m.at(60000).high, 21)
})
test('Unordered seconds, iterable inputs and conflicting revisions share ms semantics', () => {
  const a = series(60000, 3),
    b = series(60000, 3)
  const rows = [row(180), row(60, 25), row(0), row(60, 30, 2), row(120), row(60, 24)]
  for (const source of [rows, new Set(rows), rows.values()]) {
    a.history(source, seconds)
    b.history(
      rows.map((x) => ({ ...x, time: x.time * 1000 })),
      { timeUnit: 'ms' },
    )
    assert.deepEqual(a.data, b.data)
    const before = a.data
    assert.throws(() => a.history([...rows, row(60, 32, 2)], seconds), /Conflicting/)
    assert.throws(() => a.history([...rows, row(0, 2)], seconds))
    assert.equal(a.data, before)
  }
  assert.equal(a.push(row(60000, 40, 1)), 'stale')
  assert.equal(a.at(60000).high, 30)
})
