// One in-memory archive per symbol and interval in the demo server.
const minute = 60000
export function decimal(value) {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)) value = Number(value)
  return Number.isFinite(value) ? value : NaN
}
function minuteTime(raw) {
  if (typeof raw !== 'string') return NaN
  const iso = raw.replace(' ', 'T') + 'Z'
  const t = Date.parse(iso)
  if (!Number.isFinite(t) || t < 0 || new Date(t).toISOString().replace('.000Z', 'Z') !== iso)
    return NaN
  return t
}
export function archive(key, request = fetch, now = Date.now, max = 100000) {
  let bars = [],
    last = 0,
    inflight = null,
    timer = null,
    remaining = null,
    requests = 0,
    limited = false
  const clients = new Set()
  // Keep a short provisional tail across reconnects, separate from REST evidence.
  const recent = new Map()
  let closed = false
  function remember(bar) {
    if (closed) return
    const old = recent.get(bar.time)
    if (old && (bar.high < old.high || bar.low > old.low)) return
    recent.set(bar.time, bar)
    if (recent.size > 121) recent.delete(Math.min(...recent.keys()))
  }
  function snapshot() {
    if (!recent.size) return bars
    const joined = new Map(bars.map((b) => [b.time, b]))
    for (const [time, b] of recent) joined.set(time, b)
    return Array.from(joined.values())
      .sort((a, b) => a.time - b.time)
      .slice(-max)
  }
  function merge(input) {
    const map = new Map(bars.map((b) => [b.time, b]))
    for (const b of input) map.set(b.time, b)
    bars = Array.from(map.values())
      .sort((a, b) => a.time - b.time)
      .slice(-max)
  }
  async function page(count, end) {
    const url = new URL('https://api.twelvedata.com/time_series')
    url.search = new URLSearchParams({
      symbol: 'BTC/USD',
      interval: '1min',
      timezone: 'UTC',
      outputsize: String(count),
    })
    if (end !== undefined)
      url.searchParams.set('end_date', new Date(end).toISOString().slice(0, 19).replace('T', ' '))
    requests++
    const response = await request(url, {
      headers: { Authorization: 'apikey ' + key },
      signal: AbortSignal.timeout(12000),
    })
    const credits = response.headers.get('api-credits-left')
    remaining = credits == null ? null : Number(credits)
    if (!response.ok) throw Error('History request failed')
    const body = await response.json()
    if (!body.values?.length || body.meta?.symbol !== 'BTC/USD' || body.meta?.interval !== '1min')
      throw Error('Unexpected history')
    const rows = body.values.map((b) => ({
      time: minuteTime(b.datetime),
      open: decimal(b.open),
      high: decimal(b.high),
      low: decimal(b.low),
      close: decimal(b.close),
    }))
    if (
      rows.some(
        (b) =>
          !Number.isSafeInteger(b.time) ||
          b.time % minute ||
          (end !== undefined && b.time > end) ||
          ![b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0) ||
          b.low > Math.min(b.open, b.close) ||
          b.high < Math.max(b.open, b.close),
      )
    )
      throw Error('Invalid archive')
    return rows
  }
  function schedule() {
    if (closed || timer || !bars.length || bars.length >= max || limited) return
    if (bars.length >= 20000 && !(remaining >= 3)) return
    if (remaining !== null && remaining < 2) return
    timer = setTimeout(
      async () => {
        timer = null
        if (inflight) {
          schedule()
          return
        }
        const old = bars.length
        try {
          const pageRows = await page(Math.min(5000, max - old), bars[0].time - minute)
          merge(pageRows)
          if (bars.length <= old || pageRows.length < 5000) limited = true
          if (
            (old < 20000 && bars.length >= 20000) ||
            bars.length >= max ||
            limited ||
            (remaining !== null && remaining < 3)
          ) {
            for (const fn of clients) fn(bars)
          }
          console.log(
            'BTC/USD cached minutes',
            bars.length,
            'requests',
            requests,
            'credits left',
            remaining,
          )
          schedule()
        } catch {
          limited = true
          console.log('Older history unavailable. Retaining', bars.length, 'minutes')
        }
      },
      bars.length < 20000 ? 2400 : 8000,
    )
    timer.unref?.()
  }
  async function read(repair = false) {
    if (inflight) {
      await inflight
      return repair ? bars : snapshot()
    }
    if (
      bars.length &&
      now() - last < (repair ? 5000 : 30000) &&
      Math.floor(now() / minute) === Math.floor(last / minute)
    ) {
      schedule()
      return repair ? bars : snapshot()
    }
    inflight = (async () => {
      const count = bars.length
        ? Math.min(
            5000,
            Math.max(repair ? 122 : 3, Math.ceil((now() - bars.at(-1).time) / minute) + 2),
          )
        : 5000
      const rows = await page(count)
      merge(rows)
      const newest = bars.at(-1).time
      for (const b of rows) {
        const old = recent.get(b.time)
        if (old && b.time < newest && b.high >= old.high && b.low <= old.low) recent.delete(b.time)
      }
      for (const time of recent.keys()) if (time < newest - 120 * minute) recent.delete(time)
      last = now()
      console.log('BTC/USD snapshot', bars.length, 'requested', count, 'credits left', remaining)
      schedule()
      return bars
    })()
    try {
      await inflight
      return repair ? bars : snapshot()
    } finally {
      inflight = null
    }
  }
  return {
    max,
    read,
    remember,
    watch(fn) {
      clients.add(fn)
      return () => clients.delete(fn)
    },
    stats() {
      return { rows: bars.length, requests, remaining, limited }
    },
    close() {
      closed = true
      recent.clear()
      clearTimeout(timer)
      clients.clear()
    },
  }
}
