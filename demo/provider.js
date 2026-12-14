import WebSocket from 'ws'
import { decimal } from './archive.js'

const symbol = 'BTC/USD',
  step = 60000,
  tail = 120 * step
const delays = [6000, 18000, 40000]
const same = (a, b) => a && b && ['open', 'high', 'low', 'close'].every((k) => a[k] === b[k])
const covers = (a, b) => a.high >= b.high && a.low <= b.low

export function twelve(client, key, archive, Socket = WebSocket) {
  const max = archive.max ?? 100000
  const ws = new Socket('wss://ws.twelvedata.com/v1/quotes/price', {
    headers: { 'X-TD-APIKEY': key },
    handshakeTimeout: 12000,
  })
  const pending = new Map(),
    session = new Map(),
    buffer = []
  let loaded = false,
    loading = false,
    stopped = false,
    latest = -1
  let unsubscribe,
    heartbeat,
    timer,
    reading = false
  // A single symbol subscription serves all local views. A joining client must
  // receive a complete current snapshot before any incremental frame.
  const clients = new Set()
  const snapshot = new Map()
  const active = () => !stopped && clients.size > 0
  let lastSent = 0
  function join(peer) {
    if (stopped) return false
    clients.add(peer)
    peer.once('close', () => {
      clients.delete(peer)
      if (!clients.size) stop()
    })
    if (loaded && peer.readyState === 1) {
      const bars = Array.from(snapshot.values())
        .sort((a, b) => a.time - b.time)
        .slice(-max)
      peer.send(JSON.stringify({ type: 'history', bars, symbol }))
    }
    return true
  }
  function send(msg) {
    if (!active()) return
    if (msg.type === 'history') {
      snapshot.clear()
      for (const bar of msg.bars) snapshot.set(bar.time, bar)
    } else {
      const b = msg.value
      snapshot.set(b.time, b)
      if (snapshot.size > max) {
        // Late inserts may not have insertion order equal to event time.
        let earliest = Infinity
        for (const t of snapshot.keys()) if (t < earliest) earliest = t
        snapshot.delete(earliest)
      }
    }
    lastSent = Date.now()
    const text = JSON.stringify({ ...msg, symbol })
    for (const peer of clients) {
      if (peer.readyState !== 1) continue
      if (peer.bufferedAmount > 32 * 1024 * 1024) peer.close(1013, 'Slow receiver')
      else peer.send(text)
    }
  }
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    clearInterval(heartbeat)
    unsubscribe?.()
    pending.clear()
    session.clear()
    snapshot.clear()
    buffer.length = 0
    ws.terminate()
  }
  function fail() {
    if (stopped) return
    stop()
    for (const peer of clients) if (peer.readyState === 1) peer.close(1011, 'Provider unavailable')
    clients.clear()
  }
  function publish(state, bar, notify = true) {
    if (same(state.bar, bar)) return
    state.bar = { ...bar, revision: (state.bar?.revision ?? 0) + 1 }
    archive.remember?.(state.bar)
    if (notify) send({ type: 'update', value: state.bar })
  }
  // Only accept a closed snapshot that covers every observed extreme.
  function verify(bar, notify) {
    if (bar.time >= latest) return
    const state = session.get(bar.time)
    if (state && !covers(bar, state.bar)) return
    if (!state && !pending.has(bar.time)) return
    const record = state ?? {}
    publish(record, bar, notify)
    record.verified = true
    session.set(bar.time, record)
    pending.delete(bar.time)
  }
  // Batch due slots. Keep retries bounded per minute, including repeated late packets.
  function queue(time) {
    if (!pending.has(time)) pending.set(time, { attempts: 0, due: Date.now() + delays[0] })
  }
  function schedule() {
    if (reading || !active()) return
    clearTimeout(timer)
    let next = Infinity
    for (const job of pending.values()) next = Math.min(next, job.due)
    if (next < Infinity) timer = setTimeout(() => repair(next), Math.max(0, next - Date.now()))
  }
  async function repair(due) {
    if (!active()) return
    reading = true
    const batch = new Map()
    for (const [time, job] of pending) {
      if (job.due > Math.max(due, Date.now())) continue
      batch.set(time, session.get(time)?.bar)
      const delay = delays[++job.attempts]
      job.due = delay ? Date.now() + delay : Infinity
    }
    try {
      const bars = await archive.read(true)
      if (!active()) return
      for (const bar of bars.slice(-128)) {
        if (
          batch.has(bar.time) &&
          pending.has(bar.time) &&
          batch.get(bar.time) === session.get(bar.time)?.bar &&
          bar.time < bars.at(-1).time
        )
          verify(bar, true)
      }
    } catch {
      // A hole stays empty and a provisional candle retains observed prices.
    } finally {
      reading = false
      schedule()
    }
  }
  function tick(event) {
    const seconds = decimal(event.timestamp),
      price = decimal(event.price)
    const at = seconds * 1000,
      time = Math.floor(at / step) * step
    if (
      !Number.isSafeInteger(at) ||
      at < 0 ||
      at > Date.now() + step ||
      time < latest - tail ||
      !(price > 0)
    )
      return
    if (time > latest) {
      const previous = session.get(latest)
      if (previous?.ticks || previous?.bar.revision) queue(latest)
      for (let t = Math.max(latest + step, time - tail); t < time; t += step) queue(t)
      latest = time
      for (const t of pending.keys()) if (t < latest - tail) pending.delete(t)
      for (const [t, s] of session) {
        if (t < latest - tail) delete s.ticks
        if (t < latest - 5000 * step) session.delete(t)
      }
      schedule()
    }
    let state = session.get(time)
    if (!state) {
      state = {}
      session.set(time, state)
    }
    const prior = state.bar
    const ticks = (state.ticks ??= { seed: prior, points: new Map() })
    // Without sequence numbers different prices in the same second are unordered.
    // For ambiguous endpoints use the nearest unambiguous sample, then the seed.
    const points = ticks.points,
      old = points.get(at)
    // Some BTC feeds repeat the minute timestamp for successive quotes.
    // Liveness uses receipt time, never the endpoint ordering of the candle.
    const alive = () => {
      if (time === latest && Date.now() - lastSent >= 10000)
        send({ type: 'update', value: state.bar })
    }
    if (old === price || (old === null && price <= prior.high && price >= prior.low)) return alive()
    if (points.size < 256 || old !== undefined) points.set(at, old === undefined ? price : null)
    let first = Infinity,
      last = -Infinity,
      open,
      close
    for (const [stamp, p] of points) {
      if (p === null) continue
      if (stamp < first) {
        first = stamp
        open = p
      }
      if (stamp > last) {
        last = stamp
        close = p
      }
    }
    const low = Math.min(prior?.low ?? price, price),
      high = Math.max(prior?.high ?? price, price)
    publish(state, {
      time,
      low,
      high,
      open: state.verified ? prior.open : (ticks.seed?.open ?? open ?? low),
      close: state.verified ? prior.close : (close ?? ticks.seed?.close ?? low),
    })
    if (state.bar === prior) alive()
    if (time < latest && (!state.verified || state.bar !== prior)) {
      queue(time)
      schedule()
    }
  }
  function expanded(bars) {
    if (!active()) return
    const merged = new Map(bars.map((b) => [b.time, b]))
    for (const [time, state] of session) {
      const b = merged.get(time)
      if (
        b &&
        time < latest &&
        !same(b, state.ticks?.seed) &&
        (!state.verified || b.high > state.bar.high || b.low < state.bar.low)
      )
        verify(b, false)
      merged.set(time, state.bar)
    }
    for (const time of pending.keys()) {
      if (!session.has(time) && merged.has(time) && time < bars.at(-1).time)
        verify(merged.get(time), false)
    }
    schedule()
    send({
      type: 'history',
      bars: Array.from(merged.values())
        .sort((a, b) => a.time - b.time)
        .slice(-max),
    })
  }
  async function history() {
    loading = true
    const bars = await archive.read()
    if (!active()) return
    if (!bars.length) return fail()
    latest = bars.at(-1).time
    for (const bar of bars.slice(-121)) {
      session.set(bar.time, { bar, verified: bar.time < latest })
      if (bar.revision && bar.time < latest && bar.time >= latest - tail) queue(bar.time)
    }
    schedule()
    unsubscribe = archive.watch(expanded)
    send({ type: 'history', bars })
    loaded = true
    for (const event of buffer) tick(event)
    buffer.length = 0
  }
  ws.on('open', () => {
    if (!active()) return
    ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: symbol } }))
    heartbeat = setInterval(() => {
      if (ws.readyState === 1) ws.send('{"action":"heartbeat"}')
    }, 10000)
  })
  ws.on('message', (data) => {
    if (!active()) return
    try {
      const e = JSON.parse(data.toString())
      if (e.event === 'subscribe-status') {
        if (!e.success?.length) return fail()
        if (!loading) history().catch(fail)
      } else if (e.event === 'price' && e.symbol === symbol) {
        if (loaded) tick(e)
        else if (buffer.length < 256) buffer.push(e)
        else fail()
      }
    } catch {
      fail()
    }
  })
  ws.on('close', fail)
  ws.on('error', fail)
  join(client)
  return join
}
