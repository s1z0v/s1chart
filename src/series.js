// Integer UTC milliseconds. A bar describes [time, time + step).
export function duration(n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 31536000000)
    throw new RangeError('Invalid duration in ms')
  return n
}
export const floorTime = (t, step) => Math.floor(t / step) * step
export function lower(a, t) {
  let l = 0,
    r = a.length
  while (l < r) {
    const m = (l + r) >>> 1
    if (a[m].time < t) l = m + 1
    else r = m
  }
  return l
}
function timestamp(t) {
  if (!Number.isSafeInteger(t) || t < 0 || t > 8e15) throw new RangeError('Invalid UTC timestamp')
  return t
}
function bar(row, step, seconds = false) {
  const { time: raw, open, high, low, close, revision = 0 } = row
  const time = seconds ? timestamp(raw) * 1000 : raw
  if (
    timestamp(time) % step ||
    ![open, high, low, close].every(Number.isFinite) ||
    Math.min(open, close) < low ||
    Math.max(open, close) > high ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    throw new RangeError('Invalid or unaligned OHLC')
  return { time, open, high, low, close, revision }
}
function same(a, b) {
  return ['open', 'high', 'low', 'close'].every((k) => a[k] === b[k])
}
function range(rows, from, to) {
  const start = lower(rows, from),
    end = lower(rows, to)
  if (start >= end) return null
  let high = -Infinity,
    low = Infinity
  for (let i = start; i < end; i++) {
    high = Math.max(high, rows[i].high)
    low = Math.min(low, rows[i].low)
  }
  return {
    time: from,
    open: rows[start].open,
    high,
    low,
    close: rows[end - 1].close,
    count: end - start,
  }
}
// A tick has an immutable identity (event time, source sequence).
// Four extrema and two ordered endpoints suffice. No unbounded set of tick IDs.
function tickAt(tick, step, previous) {
  const { time, price, sequence = 0 } = tick
  if (!Number.isFinite(price) || !Number.isSafeInteger(sequence) || sequence < 0)
    throw new RangeError('Invalid tick')
  const bucket = floorTime(timestamp(time), step)
  if (previous && !previous.first) return 'snapshot'
  const key = [time, sequence]
  if (!previous)
    return {
      time: bucket,
      open: price,
      high: price,
      low: price,
      close: price,
      first: key,
      last: key,
    }
  const { first, last } = previous
  if (
    (time === first[0] && sequence === first[1] && price !== previous.open) ||
    (time === last[0] && sequence === last[1] && price !== previous.close)
  )
    return 'conflict'
  const before = time < first[0] || (time === first[0] && sequence < first[1])
  const after = time > last[0] || (time === last[0] && sequence > last[1])
  if (!before && !after && price <= previous.high && price >= previous.low) return 'unchanged'
  return {
    time: bucket,
    open: before ? price : previous.open,
    close: after ? price : previous.close,
    high: Math.max(previous.high, price),
    low: Math.min(previous.low, price),
    first: before ? key : first,
    last: after ? key : last,
  }
}

export function series(base, capacity = 100000) {
  duration(base)
  if (!Number.isSafeInteger(capacity) || capacity < 2 || capacity > 1000000)
    throw new RangeError('Invalid capacity')
  let rows = [],
    period = base,
    view = rows
  // Keep at most two derived periods. The base interval is always the original array.
  const cache = new Map()
  function rebuild() {
    if (period === base) {
      view = rows
      return
    }
    if (cache.has(period)) {
      view = cache.get(period)
      cache.delete(period)
    } else {
      view = []
      let last
      for (let j = 0; j < rows.length; j++) {
        const b = rows[j]
        const time = floorTime(b.time, period)
        if (last?.time !== time) {
          last = { time, open: b.open, high: b.high, low: b.low, close: b.close, count: 1 }
          view.push(last)
        } else {
          last.high = Math.max(last.high, b.high)
          last.low = Math.min(last.low, b.low)
          last.close = b.close
          last.count++
        }
      }
    }
    cache.set(period, view)
    if (cache.size > 2) cache.delete(cache.keys().next().value)
  }
  function refresh(time) {
    for (const [duration, aggregate] of cache) {
      const start = floorTime(time, duration),
        next = range(rows, start, start + duration)
      const i = lower(aggregate, start),
        exists = aggregate[i]?.time === start
      if (next) aggregate.splice(i, Number(exists), next)
      else if (exists) aggregate.splice(i, 1)
    }
  }
  function history(input, { timeUnit = 'ms' } = {}) {
    if (timeUnit !== 's' && timeUnit !== 'ms') throw RangeError('Expected timeUnit s or ms')
    const seconds = timeUnit === 's'
    if (typeof input === 'string' || typeof input?.[Symbol.iterator] !== 'function')
      throw new TypeError('Expected a collection of bars')
    if (Array.isArray(input)) {
      let ordered = true
      for (let i = 1; i < input.length; i++)
        if (!(input[i].time > input[i - 1].time)) {
          ordered = false
          break
        }
      if (ordered) {
        const skip = Math.max(0, input.length - capacity)
        const next = new Array(input.length - skip)
        for (let i = 0; i < input.length; i++) {
          const b = bar(input[i], base, seconds)
          if (i >= skip) next[i - skip] = b
        }
        rows = next
        cache.clear()
        rebuild()
        return
      }
    }
    const unique = new Map(),
      conflicts = new Set()
    for (const item of input) {
      const b = bar(item, base, seconds),
        prior = unique.get(b.time)
      if (!prior || prior.revision < b.revision) {
        unique.set(b.time, b)
        conflicts.delete(b.time)
      } else if (prior.revision === b.revision && !same(prior, b)) conflicts.add(b.time)
    }
    if (conflicts.size) throw new RangeError('Conflicting history revision')
    rows = Array.from(unique.values())
      .sort((a, b) => a.time - b.time)
      .slice(-capacity)
    cache.clear()
    rebuild()
  }
  function push(input) {
    const time = floorTime(timestamp(input.time), base)
    const i = lower(rows, time),
      prior = rows[i]?.time === time ? rows[i] : null
    if (!prior && rows.length === capacity && i === 0) return 'expired'
    const next = 'price' in input ? tickAt(input, base, prior) : bar(input, base)
    if (typeof next === 'string') return next
    if (prior && prior.revision != null && next.revision != null) {
      if (next.revision < prior.revision) return 'stale'
      if (next.revision === prior.revision) return same(next, prior) ? 'unchanged' : 'conflict'
    }
    const result = prior ? 'replace' : i === rows.length ? 'append' : 'insert'
    rows.splice(i, Number(!!prior), next)
    if (rows.length > capacity) {
      const old = rows.shift()
      refresh(old.time)
    }
    refresh(time)
    return result
  }
  function timeframe(ms) {
    if (duration(ms) % base) throw new RangeError('Use a multiple of the base interval')
    if (period !== ms) {
      period = ms
      rebuild()
    }
  }
  function at(t) {
    const time = floorTime(t, period),
      b = view[lower(view, time)]
    if (!b || b.time !== time) return null
    return {
      time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      count: b.count ?? 1,
      slots: period / base,
    }
  }
  // Only copy observed children. Missing buckets retain their positions through UTC time.
  function xray(t) {
    const parent = at(timestamp(t))
    if (!parent || period === base) return null
    const bars = []
    let highTime = null,
      lowTime = null
    const end = parent.time + period
    for (let i = lower(rows, parent.time); i < rows.length && rows[i].time < end; i++) {
      const { time, open, high, low, close } = rows[i]
      bars.push({ time, open, high, low, close })
      if (high === parent.high && highTime === null) highTime = time
      if (low === parent.low && lowTime === null) lowTime = time
    }
    const order =
      bars.length !== parent.slots
        ? 'incomplete'
        : highTime === lowTime
          ? 'same-bucket'
          : highTime < lowTime
            ? 'high-first'
            : 'low-first'
    return { parent, baseMs: base, bars, highTime, lowTime, order }
  }
  return {
    xray,
    history,
    push,
    timeframe,
    at,
    get oldestAtCapacity() {
      return rows.length === capacity ? floorTime(rows[0].time, period) : undefined
    },
    get period() {
      return period
    },
    get data() {
      return view
    },
  }
}

// A reaction becomes knowable at the close of its confirmation bar.
// The latest interval may still be forming. Never infer a close across a data gap.
export function levelEvents(rows, step, base, level, tolerance, start, end) {
  if (!Number.isFinite(level) || !Number.isFinite(tolerance) || tolerance < 0)
    throw RangeError('Invalid level band')
  const side = (x) => (x > level + tolerance ? 1 : x < level - tolerance ? -1 : 0)
  const hits = []
  let broken = 0,
    until = -1
  const stop = Math.min(rows.length - 1, lower(rows, end))
  const complete = (b) => (b.count ?? 1) === step / base
  for (let i = Math.max(1, lower(rows, start) - 10); i + 1 < stop; i++) {
    const a = rows[i - 1],
      b = rows[i],
      c = rows[i + 1]
    // A historical viewport may end inside the confirmation candle.
    if (c.time + step > end) break
    if (
      b.time - a.time !== step ||
      c.time - b.time !== step ||
      !complete(a) ||
      !complete(b) ||
      !complete(c)
    ) {
      broken = 0
      continue
    }
    const prev = side(a.close),
      now = side(b.close),
      next = side(c.close)
    const touch = b.low <= level + tolerance && b.high >= level - tolerance
    if (!prev || !next || (!touch && now === prev)) continue
    let kind
    if (now === -prev && next === now) {
      kind = now > 0 ? 'up' : 'down'
      broken = now
      until = i + 8
    } else if (next === prev && now === -prev) {
      kind = 'false'
    } else if (next === prev && touch) {
      if (prev === broken && i <= until) {
        kind = 'retest'
        broken = 0
      } else if (side(prev > 0 ? b.low : b.high) === -prev) kind = 'false'
      else kind = 'bounce'
    }
    if (!kind) continue
    if (b.time >= start) hits.push({ kind, time: b.time, confirmed: c.time + step, close: b.close })
    i++
  }
  return hits
}

// Resample an x-monotone sketch into the same number of observations as each candidate.
export function sampleSketch(points, n) {
  if (!Number.isInteger(n) || n < 5 || n > 64 || points.length < 2)
    throw RangeError('Draw a longer shape')
  for (let i = 0; i < points.length; i++) {
    const { x, y } = points[i]
    if (!Number.isFinite(x) || !Number.isFinite(y) || (i && points[i - 1].x >= x))
      throw RangeError('Draw from left to right')
  }
  const values = []
  let j = 1
  for (let i = 0; i < n; i++) {
    const x = points[0].x + ((points.at(-1).x - points[0].x) * i) / (n - 1)
    while (j + 1 < points.length && points[j].x < x) j++
    const a = points[j - 1],
      b = points[j]
    values.push(a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x))
  }
  const min = Math.min(...values),
    span = Math.max(...values) - min
  if (!(span > 0)) throw RangeError('Draw a rise or a fall')
  return values.map((v) => (v - min) / span)
}
export function matchShape(rows, step, base, sketch) {
  const n = sketch.length
  if (
    !Number.isInteger(n) ||
    n < 5 ||
    n > 64 ||
    !Array.from(sketch).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  )
    throw RangeError('Invalid outline')
  const count = rows.length - n
  if (count < 1) return []
  const scores = new Float64Array(count)
  scores.fill(Infinity)
  let streak = 0
  for (let last = 0; last < rows.length - 1; last++) {
    if (last && rows[last].time - rows[last - 1].time !== step) streak = 0
    streak = (rows[last].count ?? 1) === step / base ? streak + 1 : 0
    if (streak < n) continue
    const from = last + 1 - n
    scores[from] = shapeDistance(rows, from, sketch)
  }
  const matches = []
  for (let j = 0; j < 3; j++) {
    let at = -1,
      best = Infinity
    for (let i = 0; i < count; i++)
      if (scores[i] < best) {
        best = scores[i]
        at = i
      }
    if (at < 0) break
    const segment = rows.slice(at, at + n).map((r) => r.close)
    const next = []
    for (let i = at + n; i < Math.min(rows.length - 1, at + n + 8); i++) {
      if (rows[i].time - rows[i - 1].time !== step || (rows[i].count ?? 1) !== step / base) break
      next.push(rows[i].close)
    }
    matches.push({ time: rows[at].time, score: Math.max(0, 1 - best), segment, next })
    scores.fill(Infinity, Math.max(0, at - n + 1), at + n)
  }
  return matches
}

// The same contrast and first-difference metric for sketches and historical queries.
export function shapeDistance(rows, from, sketch) {
  const n = sketch.length
  let lo = Infinity,
    hi = -Infinity
  for (let i = from; i < from + n; i++) {
    const v = rows[i].close
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  if (hi === lo) return Infinity
  let sum = 0,
    motion = 0,
    prev = 0
  for (let i = 0; i < n; i++) {
    const delta = (rows[from + i].close - lo) / (hi - lo) - sketch[i]
    sum += delta * delta
    if (i) motion += (delta - prev) ** 2
    prev = delta
  }
  return Math.sqrt((0.75 * sum) / n + (0.25 * motion) / (n - 1))
}
