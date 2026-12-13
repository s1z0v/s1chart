import { lower } from './series.js'
const clamp = (v, l, h) => Math.max(l, Math.min(h, v))
export function camera() {
  let start = 0,
    end = 0,
    follow = true,
    step = 1,
    first = 0,
    edge = 0,
    ready = false
  function position(a, span, stick) {
    const size = clamp(span, step * 5, Math.max(step * 100, edge - first + step * 4))
    const limit = edge + size * 0.04
    end = stick ? limit : clamp(a + size, Math.min(limit, first + size * 0.7), limit)
    start = end - size
    follow = stick || end >= limit - 0.001
  }
  function sync(data, period, reset = false) {
    const oldStep = step
    step = period
    first = data[0]?.time ?? 0
    edge = data.length ? data.at(-1).time + step : 0
    if (!data.length) {
      ready = false
      start = 0
      end = step * 5
      return
    }
    if (reset || !ready) {
      position(0, step * Math.min(85, data.length + 4), true)
      ready = true
    } else if (follow) position(0, end - start, true)
    else if (oldStep !== step || start < first - (end - start) * 0.3)
      position((start + end) / 2 - Math.max(5 * step, end - start) / 2, end - start, false)
  }
  function zoom(factor, pivot = 0.5) {
    if (!ready || !Number.isFinite(factor) || factor <= 0 || !Number.isFinite(pivot)) return
    const span = end - start,
      size = clamp(span * factor, 5 * step, Math.max(100 * step, edge - first + step * 4))
    if (size !== span) position(start + (span - size) * clamp(pivot, 0, 1), size, false)
  }
  function pan(fraction) {
    if (ready && Number.isFinite(fraction) && fraction)
      position(start + fraction * (end - start), end - start, false)
  }
  function live() {
    if (ready) position(0, end - start, true)
  }
  function frame(a, b, stick = false) {
    if (!ready || !Number.isFinite(a) || !Number.isFinite(b) || b <= a)
      throw RangeError('Invalid window')
    position(a, b - a, stick)
  }
  return { frame, sync, pan, zoom, live, read: () => ({ start, end, follow }) }
}

// Summaries belong to a single chart and only cover complete blocks in the viewport.
const size = 64
export function invalidateBlocks(cache, rows, time) {
  if (!cache.length) return
  if (time === undefined) cache.length = 0
  else cache[Math.floor(lower(rows, time) / size)] = undefined
}
export function project(data, step, { start, end }, width, height, cache) {
  let left = lower(data, start - step)
  if (data[left]?.time === start - step) left++
  const right = lower(data, end)
  let min = Infinity,
    max = -Infinity
  const blocks = cache && right - left >= 32768 ? cache : null
  let i = left
  if (blocks) {
    while (i % size) {
      min = Math.min(min, data[i].low)
      max = Math.max(max, data[i++].high)
    }
    for (; i + size <= right; i += size) {
      const key = i / size
      let b = blocks[key]
      if (!b) {
        let low = Infinity,
          high = -Infinity
        for (let j = i; j < i + size; j++) {
          low = Math.min(low, data[j].low)
          high = Math.max(high, data[j].high)
        }
        b = blocks[key] = { low, high }
      }
      min = Math.min(min, b.low)
      max = Math.max(max, b.high)
    }
  }
  for (; i < right; i++) {
    min = Math.min(min, data[i].low)
    max = Math.max(max, data[i].high)
  }
  if (left === right) {
    min = 0
    max = 1
  }
  const pad = (max - min) * 0.1 || Math.max(Math.abs(max) * 0.001, 1e-8)
  min -= pad
  max += pad
  const dx = width / (end - start),
    dy = height / (max - min)
  return {
    left,
    right,
    blocks,
    min,
    max,
    width,
    height,
    slot: step * dx,
    x: (t) => (t - start) * dx,
    time: (x) => start + x / dx,
    y: (p) => (max - p) * dy,
    price: (y) => max - y / dy,
  }
}
// Merge dense marks in screen space only. Never bridge an empty slot.
export function glyphs(rows, step, s, draw) {
  let b = null,
    bin = -Infinity,
    last = -Infinity
  for (let i = s.left; i < s.right; i++) {
    const r = rows[i],
      center = s.x(r.time + step / 2),
      id = Math.floor(center / 2)
    if (s.slot >= 2) {
      draw(center, r)
      continue
    }
    if (id !== bin || r.time !== last + step) {
      if (b) draw(bin * 2 + 1, b)
      bin = id
      b = { ...r }
    } else {
      b.close = r.close
      b.high = Math.max(b.high, r.high)
      b.low = Math.min(b.low, r.low)
    }
    last = r.time
    // Only fold an entire block if its timestamps are consecutive and it fits one pixel bin.
    if (s.blocks && i % size === 0 && i + size <= s.right && s.blocks[i / size]) {
      const tail = rows[i + size - 1]
      if (
        tail.time - r.time === (size - 1) * step &&
        Math.floor(s.x(tail.time + step / 2) / 2) === bin
      ) {
        const block = s.blocks[i / size]
        b.high = Math.max(b.high, block.high)
        b.low = Math.min(b.low, block.low)
        b.close = tail.close
        last = tail.time
        i += size - 1
      }
    }
  }
  if (b) draw(bin * 2 + 1, b)
}
