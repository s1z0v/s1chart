import test from 'node:test'
import assert from 'node:assert/strict'
import { series, levelEvents, sampleSketch, matchShape } from '../src/series.js'
import { camera, project, glyphs, invalidateBlocks } from '../src/scale.js'
const bar = (time, n = 8, revision = 0) => ({
  time,
  open: n,
  high: n + 2,
  low: n - 1,
  close: n + 1,
  revision,
})
const sample = Array.from({ length: 200 }, (_, i) => bar(10000 + i * 100, i + 1))
test('unsorted input, strongest revision, copy boundary, atomic rejection', () => {
  const s = series(100)
  const b = bar(200, 55, 3)
  s.history([b, bar(0), bar(200, 5, 1)])
  b.high = 991
  const v = s.at(211)
  v.high = 0
  assert.equal(s.at(210).high, 57)
  assert.equal(s.at(100), null)
  for (const bad of [bar(250), bar(-100), bar(100, NaN), { ...bar(0), low: 999 }, bar(0, 1, -1)])
    assert.throws(() => s.history([bar(0), bad]))
  assert.throws(() => s.history([bar(0), bar(0, 99)]))
  assert.equal(s.at(200).open, 55)
})
test('duplicate, conflict, stale, gap repair and update across periods', () => {
  const s = series(100)
  s.history([bar(0), bar(200, 22, 2)])
  s.timeframe(300)
  assert.equal(s.at(0).count, 2)
  assert.equal(s.push(bar(100, 100)), 'insert')
  assert.equal(s.push(bar(100, 100)), 'unchanged')
  assert.equal(s.push(bar(100, 10)), 'conflict')
  assert.equal(s.push(bar(200, 1000, 1)), 'stale')
  assert.equal(s.at(0).high, 102)
  assert.equal(s.push(bar(100, 10, 1)), 'replace')
  assert.deepEqual(s.at(0), { time: 0, open: 8, high: 24, low: 7, close: 23, count: 3, slots: 3 })
  assert.throws(() => s.timeframe(150))
  assert.equal(s.period, 300)
  s.timeframe(100)
  assert.equal(s.at(100).high, 12)
})
test('ticks give identical OHLC after reordering and replay, including ties', () => {
  const s = series(60000)
  const events = [
    [59000, 101, 3],
    [10000, 98, 1],
    [25000, 103, 2],
    [59000, 99, 1],
    [17000, 95, 4],
  ].map(([time, price, sequence]) => ({ time, price, sequence }))
  for (let j = 0; j < 5; j++) {
    s.history([])
    for (const e of [...events, ...events.slice().reverse()]) s.push(e)
    assert.deepEqual(s.at(0), {
      time: 0,
      open: 98,
      high: 103,
      low: 95,
      close: 101,
      count: 1,
      slots: 1,
    })
    events.push(events.shift())
  }
  s.push(bar(0, 80, 2))
  assert.equal(s.push(events[0]), 'snapshot')
  assert.throws(() => s.push({ time: 50, price: Infinity }))
})
test('bounded retention also repairs the left aggregate', () => {
  const s = series(100, 5)
  s.timeframe(300)
  for (let i = 0; i < 50; i++) s.push(bar(i * 100, i))
  assert.equal(s.at(4400), null)
  assert.equal(s.at(4500).open, 45)
  assert.equal(s.push(bar(100)), 'expired')
  s.timeframe(100)
  assert.equal(s.data.length, 5)
})
test('incremental OHLC matches independent full regroup on 2000 seeded writes', () => {
  let seed = 17
  const next = () => (seed = (seed * 16807) % 2147483647)
  const s = series(100, 107)
  s.timeframe(700)
  const ref = new Map()
  for (let i = 1; i <= 2000; i++) {
    const t = (next() % 200) * 100,
      b = bar(t, next() % 1000, i)
    ref.set(t, b)
    s.push(b)
    if (ref.size > 107) ref.delete(Math.min(...ref.keys()))
    if (i % 31) continue
    const sorted = Array.from(ref.values()).sort((a, b) => a.time - b.time)
    for (let start = 0; start < 20000; start += 700) {
      const a = sorted.filter((b) => b.time >= start && b.time < start + 700)
      assert.deepEqual(
        s.at(start),
        !a.length
          ? null
          : {
              time: start,
              open: a[0].open,
              high: Math.max(...a.map((b) => b.high)),
              low: Math.min(...a.map((b) => b.low)),
              close: a.at(-1).close,
              count: a.length,
              slots: 7,
            },
      )
    }
  }
})
test('time projection is reversible, cursor anchor survives zoom, pan detaches follow', () => {
  const c = camera()
  c.sync(sample, 100)
  c.pan(-0.35)
  const scale = () => project(sample, 100, c.read(), 900, 300)
  const t = scale().time(300)
  c.zoom(0.5, 1 / 3)
  assert.ok(Math.abs(scale().x(t) - 300) < 1e-8)
  const old = c.read()
  c.sync([...sample, bar(30000)], 100)
  assert.deepEqual(c.read(), old)
  c.sync(
    sample.filter((b) => b.time % 500 === 0),
    500,
  )
  assert.deepEqual(c.read(), old)
  c.live()
  assert.equal(c.read().follow, true)
  const s = scale()
  assert.ok(Math.abs(s.price(s.y(42)) - 42) < 1e-7)
})
test('flat and empty domains stay finite, no accidental merging across gaps', () => {
  for (const data of [[], [{ time: 0, low: 0, high: 0 }]]) {
    const p = project(data, 100, { start: 0, end: 200 }, 100, 100)
    assert.ok(Number.isFinite(p.y(0)))
  }
  const rows = [bar(0), bar(100, 15), bar(400, 19), bar(11000, 200)]
  const p = project(rows, 100, { start: 0, end: 10000 }, 10, 100)
  const marks = []
  glyphs(rows, 100, p, (x, b) => marks.push(b))
  assert.equal(marks.length, 2)
  assert.equal(marks[0].high, 17)
  assert.equal(marks[1].open, 19)
  assert.ok(p.max < 30)
})
test('first push before any history is visible, duplicate time needs sequence', () => {
  const s = series(60000)
  assert.equal(s.push({ time: 5, price: 42 }), 'append')
  assert.equal(s.at(5).close, 42)
  assert.equal(s.push({ time: 5, price: 43 }), 'conflict')
  assert.equal(s.push({ time: 5, price: 43, sequence: 1 }), 'replace')
  assert.equal(s.at(5).close, 43)
})
test('only the highest historical revision decides conflicts, independent of order', () => {
  const s = series(60000),
    a = bar(0, 1, 1),
    b = bar(0, 2, 1),
    c = bar(0, 3, 2)
  for (const list of [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, b, a],
    [c, a, b],
  ]) {
    s.history(list)
    assert.equal(s.at(0).open, 3)
  }
  assert.throws(() => s.history([c, bar(0, 4, 2)]), /Conflicting/)
  assert.equal(s.at(0).open, 3)
})

test('cached periods track inactive corrections, eviction and history replacement', () => {
  const s = series(100, 4)
  s.history([bar(0, 10), bar(100, 92), bar(200, 12), bar(300, 13)])
  s.timeframe(400)
  s.timeframe(200)
  s.timeframe(100)
  s.push(bar(100, 11, 1))
  s.push(bar(400, 14))
  s.timeframe(400)
  assert.equal(s.at(0).high, 15)
  assert.equal(s.at(0).open, 11)
  s.timeframe(200)
  assert.equal(s.at(0).count, 1)
  s.timeframe(300)
  s.timeframe(400)
  assert.equal(s.at(400).open, 14)
  s.history([bar(900, 20)])
  s.timeframe(300)
  assert.equal(s.at(0), null)
  assert.equal(s.at(900).open, 20)
})
test('Candle X-Ray: sparse, corrected, repeated and ambiguous extrema, copies, eviction', () => {
  const s = series(100, 6)
  const input = [9, 3, 9, 6, 3].map((n, i) => bar(i * 100, n))
  s.history(input)
  assert.equal(s.xray(0), null)
  s.timeframe(500)
  assert.equal(s.xray(550), null)
  const first = s.xray(499)
  assert.deepEqual(
    [first.order, first.highTime, first.lowTime, first.bars.length],
    ['high-first', 0, 100, 5],
  )
  first.bars[0].high = 10000
  assert.equal(s.xray(0).bars[0].high, 11)
  s.push(bar(0, 6, 1))
  assert.equal(s.xray(0).order, 'low-first')
  s.push({ ...bar(100, 3, 1), high: 15 })
  assert.equal(s.xray(0).order, 'same-bucket')
  s.history(input.filter((b) => b.time !== 200))
  assert.equal(s.xray(0).order, 'incomplete')
  assert.deepEqual(
    s.xray(0).bars.map((b) => b.time),
    [0, 100, 300, 400],
  )
  s.push(input[2])
  assert.equal(s.xray(0).order, 'high-first')
  s.push(bar(500))
  s.push(bar(600))
  assert.equal(s.xray(0).order, 'incomplete')
  s.history([])
  assert.equal(s.xray(0), null)
})
test('ordered history validates discarded prefix before replacing rows and caches', () => {
  const s = series(100, 3)
  s.history([bar(0), bar(100), bar(200)])
  s.timeframe(200)
  s.timeframe(300)
  const before = s.xray(0)
  assert.throws(() => s.history([{ ...bar(0), low: 70 }, bar(100), bar(200), bar(300)]))
  assert.deepEqual(s.xray(0), before)
  const next = [bar(0), bar(100, 12), bar(200, 9), bar(300, 6)]
  s.history(next)
  next[1].high = 100
  assert.equal(s.at(0).count, 2)
  s.timeframe(200)
  assert.equal(s.at(0).high, 14)
  assert.equal(s.at(0).count, 1)
  assert.equal(s.push(bar(100, 15, 2)), 'replace')
  s.timeframe(300)
  assert.equal(s.at(0).high, 17)
  assert.equal(s.push(bar(0)), 'expired')
  s.history(new Set([bar(200), bar(0), bar(0, 25, 3)]))
  assert.equal(s.at(0).high, 27)
})
test('block summaries preserve exact screen bins, gaps, edge fragments and corrections', () => {
  const rows = Array.from({ length: 80000 }, (_, i) =>
    bar((i + (i >= 32021 ? 5 : 0)) * 100, 7 + Math.sin(i / 7)),
  )
  const cache = []
  function check(start, end, width) {
    function trace(c) {
      const p = project(rows, 100, { start, end }, width, 320, c)
      const out = [p.min, p.max, p.left, p.right]
      glyphs(rows, 100, p, (x, b) => out.push([x, b.time, b.open, b.high, b.low, b.close]))
      return out
    }
    assert.deepEqual(trace(cache), trace())
  }
  for (const w of [320, 1119, 2150]) {
    check(0, 8.1e6, w)
    check(15108, 7693210, w)
  }
  rows[34569].high = 10000
  invalidateBlocks(cache, rows, rows[34569].time)
  check(1234, 7491000, 640)
  rows.splice(412, 1)
  invalidateBlocks(cache, rows)
  check(6000, 7900000, 340)
})
test('Level Story confirms with a completed next close, handles gaps and distinguishes five reactions', () => {
  const b = (close, low = close, high = close) => ({ open: close, high, low, close })
  const events = (input, end = 1e5) =>
    levelEvents(
      input.map((v, i) => ({ time: i * 100, ...v })),
      100,
      100,
      10,
      0.1,
      0,
      end,
    )
  const hi = b(12),
    lo = b(8),
    touch = b(12, 10.05),
    under = b(8, 8, 9.98)
  assert.deepEqual(events([lo, hi, hi]), [])
  assert.deepEqual(events([lo, hi, hi, lo], 299), [])
  assert.equal(events([lo, hi, hi, lo], 300)[0].confirmed, 300)
  assert.deepEqual(events([lo, hi, hi, lo]), [{ time: 100, confirmed: 300, kind: 'up', close: 12 }])
  assert.equal(events([hi, lo, lo, hi])[0].kind, 'down')
  assert.equal(events([hi, touch, hi, hi])[0].kind, 'bounce')
  assert.equal(events([lo, under, lo, lo])[0].kind, 'bounce')
  assert.equal(events([hi, lo, hi, hi])[0].kind, 'false')
  assert.equal(events([lo, b(8, 8, 11), lo, lo])[0].kind, 'false')
  assert.deepEqual(
    events([lo, hi, hi, touch, hi, lo]).map((e) => e.kind),
    ['up', 'retest'],
  )
  assert.deepEqual(
    events([lo, hi, hi, ...Array(8).fill(hi), touch, hi, lo]).map((e) => e.kind),
    ['up', 'bounce'],
  )
  assert.deepEqual(events([hi, lo, { ...lo, time: 240 }, lo]), [])
  assert.deepEqual(events([lo, { ...hi, count: 0 }, hi, hi]), [])
  assert.throws(() => levelEvents([], 100, 100, 10, -1, 0, 100))
})
test('Draw to Search ranks scaled copies, excludes gaps, rejects flat sketches and stops at last closed bar', () => {
  const path = [1, 3, 1, 4, 2, 5],
    q = sampleSketch(
      path.map((y, x) => ({ x, y })),
      6,
    )
  const rows = Array.from({ length: 19 }, (_, i) =>
    bar(i * 100, path[i % 6] * (1 + Math.floor(i / 6)) + 2),
  )
  const matches = matchShape(rows, 100, 100, q)
  assert.deepEqual(
    matches.map((r) => r.time),
    [0, 600, 1200],
  )
  assert.ok(matches.every((r) => r.score === 1))
  assert.deepEqual(matches[2].next, [])
  assert.equal(matches[0].next.length, 8)
  matches[0].segment[0] = 999
  assert.notEqual(rows[0].close, 999)
  const gap = rows.slice(0, 10).filter((_, i) => i !== 3)
  assert.deepEqual(matchShape(gap, 100, 100, q), [])
  const cut = rows.filter((_, i) => i !== 7)
  assert.equal(matchShape(cut, 100, 100, q)[0].next.length, 1)
  assert.deepEqual(
    matchShape(
      rows.slice(0, 7).map((b, i) => ({ ...b, count: i === 4 ? 0 : 1 })),
      100,
      100,
      q,
    ),
    [],
  )
  assert.throws(() =>
    sampleSketch(
      [
        { x: 1, y: 2 },
        { x: 2, y: 2 },
      ],
      6,
    ),
  )
  assert.throws(() =>
    sampleSketch(
      [
        { x: 3, y: 2 },
        { x: 1, y: 1 },
      ],
      6,
    ),
  )
})

import { analogSearch } from '../src/analog.js'
const outline = Array.from({ length: 32 }, (_, i) => 100 + (i % 5) + Math.sin(i))
const episode = (change) => [...outline, ...Array(8).fill(outline.at(-1) + change)]
const scan = (prices, n = prices.length) =>
  analogSearch({
    step: 60,
    cutoff: n * 60,
    pairs: Float64Array.from(prices.flatMap((v, i) => [60 * i, v])),
  })
test('Analog similarity ignores continuation, respects a past cutoff and rejects gaps or weak shapes', () => {
  const prices = [...episode(1), ...outline.map((x) => x * 3 + 50)]
  const a = scan(prices)
  assert.equal(a.matches.length, 1)
  assert.ok(a.matches[0].score > 0.99999)
  assert.equal(a.stats.up, 1)
  assert.equal(scan([...episode(-10), ...prices.slice(40)]).matches[0].score, a.matches[0].score)
  assert.deepEqual(scan([...prices, ...episode(90)], 72), a)
  for (const i of [1, 31, 33, 39, 40, 71]) assert.equal(scan(prices.with(i, NaN)).matches.length, 0)
  assert.equal(scan([...episode(1), ...outline.map((x) => 200 - x)]).matches.length, 0)
  assert.equal(scan([...episode(1), ...Array(32).fill(23)]).matches.length, 0)
  const times = prices.flatMap((v, i) => [60 * i, v])
  times.splice(66, 2)
  assert.equal(analogSearch({ pairs: times, step: 60, cutoff: 72 * 60 }).matches.length, 0)
})
test('Parallel Futures reserves all 40 bars, computes the actual distribution and an unfiltered background', () => {
  const a = scan([...episode(-1), ...episode(0), ...episode(2), ...outline])
  assert.deepEqual(
    a.matches.map((m) => m.time),
    [0, 2400, 4800],
  )
  assert.deepEqual(
    [a.stats.n, a.stats.down, a.stats.up, a.stats.flat, a.stats.median],
    [3, 1, 1, 1, 0],
  )
  assert.deepEqual(a.baseline, a.stats)
  assert.equal(a.matches[0].path[0], 0)
  const b = scan([...Array.from({ length: 110 }, () => episode(1)).flat(), ...outline])
  assert.equal(b.baseline.n, 110)
  assert.equal(b.stats.n, 100)
  assert.ok(b.matches.every((m, i) => m.time === i * 2400 && m.time + 2400 <= b.cutoff - 32 * 60))
  const c = scan([...Array(40).fill(80), ...episode(1), ...outline])
  assert.equal(c.baseline.flat, 1)
  assert.equal(c.stats.flat, 0)
})
