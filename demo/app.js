import { createChart } from '../index.js'
const el = (id) => document.getElementById(id)
import { series, sampleSketch, shapeDistance } from '../src/series.js'
const extensions = new Set(
  (document.querySelector('script[data-extensions]')?.dataset.extensions || '')
    .split(/\s+/)
    .filter(Boolean),
)
const enabled = (id) =>
  id === 'pan' ||
  (id === 'guide' && [...extensions].some((name) => name !== 'agent')) ||
  extensions.has(id === 'example' ? 'xray' : id)
const mini = el('detail')
let episodeTime = null
// Inspect one 5m parent without changing the active 1m series, camera or level.
function inspectEpisode(time) {
  const base = 60000,
    start = Math.floor(time / (5 * base)) * 5 * base
  const slice = series(base, 5)
  const end = chart.viewport().end
  const minutes = Array.from({ length: 5 }, (_, i) => start + i * base)
    .filter((t) => t < end)
    .map((t) => chart.inspect(t))
    .filter(Boolean)
  slice.history(minutes)
  slice.timeframe(5 * base)
  const detail = slice.xray(time)
  episodeTime = detail ? time : null
  display(detail)
}
import { shortDate, fullTime, clockTime as fmtTime } from '../src/render.js'
const money = (p) => p.toFixed(2)
let active = null,
  focus = null
function display(detail) {
  if (active?.parent.time !== detail?.parent.time) {
    focus = null
    // Reveal the next candle without interrupting someone reading a live update.
    if (detail && active && matchMedia('(max-width: 700px), (max-height: 525px)').matches)
      el('inspector').scrollTop = 0
  }
  active = detail
  el('lens').hidden = !detail
  if (!detail) {
    el('range-details').open = false
    return
  }
  const { parent: b, baseMs, order, highTime, lowTime } = detail
  el('range').textContent = shortDate(b.time)
  el('range-times').textContent = fullTime(b.time) + ' to ' + fmtTime(b.time + baseMs * b.slots)
  el('coverage').textContent = b.count + '/' + b.slots + ' × 1m'
  el('coverage').dataset.partial = order === 'incomplete'
  el('order').textContent = {
    'high-first': 'High came first',
    'low-first': 'Low came first',
    'same-bucket': 'Order unknown',
    incomplete: 'Order unknown',
  }[order]
  el('explain').textContent =
    order === 'incomplete'
      ? 'Some minutes are unavailable. Only observed extremes are shown.'
      : order === 'same-bucket'
        ? 'Both extremes are in the same minute.'
        : ''
  for (const [key, t] of [
    ['high', highTime],
    ['low', lowTime],
  ]) {
    el(key).textContent = money(b[key])
    el(key + '-t').textContent = fmtTime(t)
  }
  paintDetail()
}
function paintDetail() {
  if (!active) return
  const { parent: b, bars, baseMs, highTime, lowTime } = active
  const w = mini.clientWidth,
    h = mini.clientHeight,
    dpr = devicePixelRatio || 1
  if (!w || !h) return
  mini.width = Math.round(w * dpr)
  mini.height = Math.round(h * dpr)
  const c = mini.getContext('2d')
  c.scale(dpr, dpr)
  const slot = w / b.slots,
    bw = Math.max(3, Math.min(slot * 0.47, 22))
  const y = (p) =>
    b.high === b.low ? (h - 18) / 2 : 17 + ((b.high - p) / (b.high - b.low)) * (h - 55)
  const stride = Math.ceil(45 / slot)
  c.font = '11px system-ui'
  c.textAlign = 'center'
  for (let i = 0; i < b.slots; i++) {
    const t = b.time + i * baseMs,
      r = bars.find((a) => a.time === t)
    const x = (i + 0.5) * slot
    if (focus === i || !r) {
      c.fillStyle = r ? '#dae9ff' : '#fcecd7'
      c.fillRect(i * slot + 1, 0, slot - 2, h - 20)
    }
    if (r) {
      c.fillStyle = r.close >= r.open ? '#048670' : '#df584c'
      c.fillRect(x - 0.75, y(r.high), 1.5, Math.max(1, y(r.low) - y(r.high)))
      c.fillRect(
        x - bw / 2,
        Math.min(y(r.open), y(r.close)),
        bw,
        Math.max(1, Math.abs(y(r.open) - y(r.close))),
      )
      c.fillStyle = '#174fa7'
      if (highTime === t) c.fillText('H', x, y(r.high) - 5)
      if (lowTime === t) c.fillText('L', x, y(r.low) + 13)
    } else {
      c.fillStyle = '#86551a'
      c.fillText('?', x, h / 2)
    }
    if ((i % stride === 0 && x >= 18 && x < w - 18) || i === focus) {
      c.fillStyle = '#516987'
      if (focus === null || stride === 1 || i === focus)
        c.fillText(fmtTime(t), Math.max(18, Math.min(x, w - 18)), h - 4)
    }
  }
  const t = b.time + focus * baseMs,
    r = bars.find((a) => a.time === t)
  el('values').textContent =
    focus === null
      ? 'Tap a minute for prices'
      : fmtTime(t) +
        '  ·  ' +
        (r
          ? ['open', 'high', 'low', 'close']
              .map((k) => k[0].toUpperCase() + ' ' + money(r[k]))
              .join('   ')
          : 'No observation')
}
function pointAt(e) {
  if (!active) return
  const bounds = mini.getBoundingClientRect()
  const next = Math.max(
    0,
    Math.min(
      active.parent.slots - 1,
      Math.floor(((e.clientX - bounds.left) / bounds.width) * active.parent.slots),
    ),
  )
  if (next !== focus) {
    focus = next
    paintDetail()
  }
}
mini.onpointermove = mini.onpointerdown = pointAt
mini.onpointerleave = (e) => {
  if (e.pointerType === 'mouse') {
    focus = null
    paintDetail()
  }
}
const observer = new ResizeObserver(paintDetail)
observer.observe(mini)
function dismiss() {
  if (episodeTime !== null) {
    episodeTime = null
    display(null)
  }
  chart.select(null)
}
el('dismiss').onclick = dismiss
function escape(e) {
  if (e.key === 'Escape' && active) {
    dismiss()
    e.stopImmediatePropagation()
  }
}
document.addEventListener('keydown', escape)
function example() {
  if (chart.viewport().period === 60000) document.querySelector('[data-min="5"]').click()
  const { start, end, period } = chart.viewport()
  const mid = Math.floor((start + end) / 2 / period) * period
  for (let i = 0; i < Math.min(200, Math.ceil((end - start) / period) + 2); i++) {
    const t = mid + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * period
    if (t + period <= start || t >= end) continue
    const detail = chart.xray(t)
    if (detail) {
      chart.select(t)
      return
    }
  }
}
el('example').onclick = () => {
  tools.reset()
  example()
}
let preview = enabled('example') && location.hash === '#xray'
let started = false

let shell,
  historyTools,
  ended = false
function connectionStatus(status) {
  if (status === 'streaming') {
    if (!started) tools.start()
    started = true
    el('example').disabled = !enabled('example')
    if (preview) {
      preview = false
      example()
    }
  }
  el('status').textContent = {
    connecting: 'Connecting',
    streaming: 'Connected',
    invalid: 'Invalid data',
    reconnecting: 'Reconnecting',
  }[status]
  el('status').dataset.ok = status === 'streaming'
}
const chart = createChart(el('chart'), {
  onSelect: enabled('example') ? display : undefined,
  onDataChange: () => {
    if (episodeTime !== null) inspectEpisode(episodeTime)
    tools.refresh()
    historyTools?.refresh()
    shell?.refresh()
  },
  onStatus: connectionStatus,
  onInspect(hit) {
    historyTools?.refresh()
    shell?.refresh()
    navigationLab.update()
    if (tools.refresh()) return
    el('hint').textContent = hit
      ? hit.bar
        ? hit.bar.count + ' of ' + hit.bar.slots + ' intervals present'
        : 'No observations'
      : chart.viewport().period === 60000
        ? 'Hover or tap to inspect a candle'
        : 'Tap a candle to reveal its minutes'
  },
})
const tools =
  enabled('level') || enabled('draw')
    ? analysis(chart)
    : {
        start() {},
        refresh() {
          return false
        },
        reset() {},
        destroy() {},
      }
const navigationLab = navigation(chart)
const [symbol, feed] = location.pathname === '/demo/index.html'
  ? ['TEST/USD', '/feed']
  : location.pathname === '/live'
    ? ['BTC/USD', '/twelve']
    : ['BTC/USDT', null]
const quote = symbol.split('/')[1]
document.querySelector('h1').textContent = symbol.replace('/', ' / ')
el('feed').textContent = !feed ? 'Binance · Spot' : feed === '/feed' ? 'Simulated WebSocket' : 'Twelve Data · WebSocket'
chart.setSeries(symbol)
const spot = feed ? null : spotFeed(chart, connectionStatus)
if (feed) chart.connect((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + feed)
const buttons = document.querySelectorAll('[data-min]')
// In the demo a timeframe button changes the time per candle, not the zoom.
// Retain the original midpoint when a wider window hits a history boundary.
let periodAnchor
function switchPeriod(period) {
  const before = chart.viewport()
  if (before.period === period) return
  const sameView = periodAnchor && periodAnchor.view.period === before.period &&
    periodAnchor.view.start === before.start && periodAnchor.view.end === before.end &&
    periodAnchor.view.follow === before.follow
  const anchor = sameView ? periodAnchor : {
    center: (before.start + before.end) / 2,
    count: (before.end - before.start) / before.period,
    follow: before.follow,
  }
  chart.setTimeframe(period)
  if (!started || !anchor.count) return
  const half = anchor.count * period / 2
  chart.setWindow(anchor.center - half, anchor.center + half, anchor.follow)
  periodAnchor = { ...anchor, view: chart.viewport() }
}
for (const b of buttons)
  b.onclick = () => {
    tools.reset()
    shell?.closeExport()
    switchPeriod(Number(b.dataset.min) * 60000)
    for (const item of buttons) item.setAttribute('aria-pressed', String(b === item))
  }
el('edge').onclick = () => {
  periodAnchor = null
  if (!el('prediction').hidden && el('replay').getAttribute('aria-pressed') === 'true')
    el('now').click()
  else chart.live()
}
el('in').onclick = () => chart.zoom(0.7)
el('out').onclick = () => chart.zoom(1.4)
window.addEventListener(
  'pagehide',
  () => {
    ended = true
    spot?.destroy()
    shell?.destroy()
    historyTools?.destroy()
    navigationLab.destroy()
    tools.destroy()
    observer.disconnect()
    document.removeEventListener('keydown', escape)
    mini.onpointerdown = mini.onpointermove = mini.onpointerleave = null
    active = null
    chart.destroy()
  },
  { once: true },
)

// Tool gestures capture only the active drawing surface. The chart owns normal navigation.
function analysis(chart) {
  const root = el('stage'),
    canvas = el('ink'),
    ctx = canvas.getContext('2d'),
    abort = new AbortController()
  const colors = {
    bounce: ['Bounce', '●', '#007b55', '#d8f5e7'],
    up: ['Break up', '▲', '#1258cf', '#e1ebff'],
    down: ['Break down', '▼', '#ca3446', '#ffe5e8'],
    false: ['False break', '◆', '#b45309', '#ffecd5'],
    retest: ['Retest', '■', '#7940c8', '#efe5ff'],
  }
  const listen = (node, name, fn) =>
    node.addEventListener(name, fn, { capture: true, signal: abort.signal })
  const hint = (t) => {
    el('hint').textContent = t
  }
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
  let mode = 'pan',
    level = null,
    events = [],
    highlight = null,
    marks = [],
    key = '',
    gesture = null,
    frame = null
  let points = [],
    previous = null,
    results = null,
    chosen = -1,
    showNext = false,
    warning = '',
    finder = null,
    searchVersion = -1
  const plot = () => {
    const p = chart.coordinates()
    if (p?.offsetPx) {
      const x = p.x
      p.x = (t) => x(t) + p.offsetPx
    }
    return p
  }
  const period = () => chart.viewport().period
  function schedule() {
    if (frame === null) frame = requestAnimationFrame(paint)
  }
  function resetView() {
    if (previous) {
      chart.setWindow(previous.start, previous.end, previous.follow)
      previous = null
    }
    chosen = -1
    showNext = false
  }
  function endGesture() {
    const g = gesture
    gesture = null
    if (g && root.hasPointerCapture(g.id)) root.releasePointerCapture(g.id)
  }
  function switchMode(next) {
    chart.cancelGesture()
    endGesture()
    resetView()
    dismiss()
    mode = next
    level = null
    points = []
    stopSearch()
    results = null
    events = []
    marks = []
    key = ''
    highlight = null
    warning = ''
    el('story').hidden = mode !== 'level'
    el('matches').hidden = true
    el('clear-tool').hidden = mode === 'pan'
    for (const id of ['pan', 'level', 'draw'])
      el(id).setAttribute('aria-pressed', String(id === mode))
    if (mode === 'pan')
      hint(
        period() === 60000
          ? 'Hover or tap to inspect a candle'
          : 'Tap a candle to reveal its minutes',
      )
    schedule()
  }
  function style(node, kind) {
    node.style.setProperty('--color', colors[kind][2])
    node.style.setProperty('--light', colors[kind][3])
  }
  function selectEvent(t, scroll = false) {
    if (highlight === t) return
    highlight = t
    for (const b of el('strip').children) {
      const selected = +b.dataset.time === t
      b.setAttribute('aria-pressed', String(selected))
      if (selected && scroll) {
        const strip = el('strip')
        strip.scrollLeft =
          b.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + b.clientWidth / 2
      }
    }
    const hit = events.find((e) => e.time === t)
    el('episode').title = hit ? fullTime(t) + ' · Confirmed ' + fullTime(hit.confirmed) : ''
    el('episode').textContent = hit
      ? colors[hit.kind][0] +
        ' · ' +
        shortDate(t) +
        ' · Confirmed ' +
        fmtTime(hit.confirmed) +
        ' · Close ' +
        money(hit.close)
      : events.length
        ? 'Select a reaction'
        : 'Move the level closer to the candles or zoom out.'
    el('inside').hidden = !hit || !enabled('example')
    el('inside').textContent = period() === 60000 ? 'Open 5m X-Ray' : 'Open in X-Ray'
    schedule()
  }
  function story(p) {
    const view = chart.viewport()
    if (level === null) level = +p.price(p.height * 0.5).toFixed(2)
    const tolerance = Math.max(0.01, Math.abs(level) * 0.0001)
    const nextKey = [view.start, view.end, view.period, p.version, level].join('/')
    if (nextKey !== key) {
      key = nextKey
      const old = events.map((e) => e.kind + e.time).join(',')
      events = chart.levelStory(level, tolerance)
      el('story-title').textContent =
        money(level) +
        ' ' + quote + ' · ' +
        events.length +
        (events.length === 1 ? ' reaction' : ' reactions')
      el('rule').textContent = 'Tolerance ±' + tolerance.toFixed(3) + ' ' + quote + '.'
      if (
        old !== events.map((e) => e.kind + e.time).join(',') ||
        !events.length ||
        !el('strip').childElementCount
      ) {
        const counts = el('counts'),
          strip = el('strip')
        counts.replaceChildren()
        strip.replaceChildren()
        for (const [kind, [name, mark]] of Object.entries(colors)) {
          const tag = document.createElement('span'),
            num = document.createElement('b')
          style(tag, kind)
          num.textContent = events.filter((e) => e.kind === kind).length
          tag.append(mark + ' ' + name, num)
          counts.append(tag)
        }
        const fragment = document.createDocumentFragment()
        for (const e of events) {
          const b = document.createElement('button'),
            sign = document.createElement('i')
          style(b, e.kind)
          b.dataset.time = e.time
          sign.textContent = colors[e.kind][1]
          b.append(sign, fmtTime(e.time))
          b.title = colors[e.kind][0] + ' · ' + fullTime(e.time)
          b.setAttribute('aria-label', b.title)
          fragment.append(b)
        }
        strip.append(fragment)
      }
      const t = events.some((e) => e.time === highlight) ? highlight : null
      highlight = undefined
      selectEvent(t)
    }
    const y = p.y(level)
    marks = []
    if (y < 0 || y > p.height) {
      hint('Level is outside the view. Tap the chart to place it again.')
      return
    }
    hint('Drag the line or tap a price')
    const band = Math.max(2, Math.abs(p.y(level + tolerance) - y))
    ctx.fillStyle = '#2762ee12'
    ctx.fillRect(0, y - band, p.width, band * 2)
    ctx.fillStyle = '#2355c5'
    ctx.fillRect(0, y - 1, p.width, 2)
    ctx.fillRect(p.width, clamp(y - 12, 0, p.height - 24), 72, 24)
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.font = 'bold 11px system-ui'
    ctx.textBaseline = 'middle'
    ctx.fillText(money(level), p.width + 36, clamp(y, 12, p.height - 12), 68)
    let last = -Infinity
    for (const e of events) {
      const x = clamp(p.x(e.time + view.period / 2), 8, p.width - 8)
      if (x - last < 17 && highlight !== e.time) continue
      last = x
      marks.push({ ...e, x, y })
    }
    for (const e of marks.sort(
      (a, b) => Number(a.time === highlight) - Number(b.time === highlight),
    )) {
      const hit = e.time === highlight
      ctx.globalAlpha = highlight !== null && !hit ? 0.24 : 1
      if (hit) {
        ctx.fillStyle = colors[e.kind][3]
        ctx.globalAlpha = 0.55
        ctx.fillRect(
          e.x - Math.max(7, (p.width * view.period) / (view.end - view.start) / 2),
          0,
          Math.max(14, (p.width * view.period) / (view.end - view.start)),
          p.height,
        )
        ctx.globalAlpha = 1
      }
      ctx.beginPath()
      ctx.arc(e.x, y, hit ? 11 : 8, 0, Math.PI * 2)
      ctx.fillStyle = colors[e.kind][2]
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.font = hit ? 'bold 13px system-ui' : 'bold 10px system-ui'
      ctx.fillText(colors[e.kind][1], e.x, y)
    }
    ctx.globalAlpha = 1
  }
  const stripAction = (e) => {
    const button = e.target.closest('[data-time]')
    if (button) selectEvent(+button.dataset.time)
  }
  for (const type of ['click', 'pointerover', 'focusin']) listen(el('strip'), type, stripAction)
  listen(el('inside'), 'click', () => {
    if (highlight === null) return
    const target = highlight
    if (period() === 60000) inspectEpisode(target)
    else chart.select(target)
  })
  function path(c, coords, color, width = 2, dotted = false) {
    if (!coords.length) return
    c.save()
    c.beginPath()
    coords.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
    c.lineWidth = width
    c.lineJoin = 'round'
    c.lineCap = 'round'
    c.strokeStyle = color
    if (dotted) c.setLineDash([5, 4])
    c.stroke()
    c.restore()
  }
  const palette = ['#245bea', '#7a42d2', '#067f78']
  function fit(c) {
    const d = devicePixelRatio || 1,
      w = c.canvas.clientWidth,
      h = c.canvas.clientHeight
    if (c.canvas.width !== Math.round(w * d) || c.canvas.height !== Math.round(h * d)) {
      c.canvas.width = Math.round(w * d)
      c.canvas.height = Math.round(h * d)
    }
    c.setTransform(d, 0, 0, d, 0, 0)
    c.clearRect(0, 0, w, h)
    return { w, h }
  }
  const change = (first, last) => (first === 0 ? null : (100 * (last - first)) / Math.abs(first))
  function percent(v) {
    if (v === null) return 'N/A'
    if (v !== 0 && Math.abs(v) < 0.00005) return v < 0 ? '↓ <0.0001%' : '↑ <0.0001%'
    return (v > 0 ? '+' : '') + v.toFixed(v !== 0 && Math.abs(v) < 0.005 ? 4 : 2) + '%'
  }
  const color = (v) => (v > 0 ? '#08765f' : v < 0 ? '#c33c39' : '#425773')
  const horizon = () => (8 * period()) / 60000
  function stopSearch() {
    finder?.terminate()
    finder = null
  }
  function loadPage(page, select = true) {
    if (!results || page < 0 || (page > 0 && page * 3 >= results.hits.length)) return
    const { hits, sketch, cutoff } = results
    const n = sketch.length,
      step = period(),
      first = page * 3
    const slice = hits.slice(first, first + 3)
    const matches = []
    for (const hit of slice) {
      const segment = [],
        next = []
      let high = -Infinity,
        low = Infinity
      for (let j = 0; j < n + 8; j++) {
        const t = hit.time + j * step
        if (t >= cutoff) break
        const b = chart.inspect(t)
        if (!b || b.count !== b.slots) break
        if (j < n) segment.push(b.close)
        else {
          next.push(b.close)
          high = Math.max(high, b.high)
          low = Math.min(low, b.low)
        }
      }
      if (
        segment.length !== n ||
        Math.abs(
          1 -
            shapeDistance(
              segment.map((close) => ({ close })),
              0,
              sketch,
            ) -
            hit.score,
        ) > 1e-8
      ) {
        refreshSearch()
        return
      }
      const move = next.length === 8 ? change(segment.at(-1), next.at(-1)) : null
      matches.push({ ...hit, segment, next, move, high, low })
    }
    results.page = page
    results.matches = matches
    const end = first + matches.length
    el('sketch-pages').hidden = !hits.length
    el('sketch-prev').disabled = first === 0
    el('sketch-next').disabled = end === hits.length
    el('sketch-next').textContent =
      end === hits.length ? 'End' : 'Next ' + Math.min(3, hits.length - end) + ' →'
    results.position = hits.length ? first + 1 + '-' + end + ' of ' + hits.length : ''
    el('match-title').textContent = hits.length + ' ' + (hits.length === 1 ? 'match' : 'matches')
    const firstDay = results.start === undefined ? '' : shortDate(results.start)
    const lastDay = results.last === undefined ? '' : shortDate(results.last)
    const span = firstDay === lastDay ? firstDay : firstDay + ' - ' + lastDay
    el('sketch-span').textContent = (span ? span + ' · ' : '') + n + ' bars × ' + step / 60000 + 'm'
    if (select) {
      if (matches.length) choose(0, true)
      else resetView()
    }
    schedule()
  }
  function filterHits() {
    if (!results) return
    results.hits = results.all.filter((m) => 100 * m.score >= Number(el('sketch-filter').value))
    if (el('sketch-sort').value === 'recent') results.hits.sort((a, b) => b.time - a.time)
    loadPage(0)
  }
  function refreshSearch() {
    if (!results) return
    const query = results.sketch
    resetView()
    requestSearch(query)
  }
  function requestSearch(query) {
    stopSearch()
    const snapshot = chart.closedHistory()
    const { step, cutoff, version, pairs } = snapshot
    const start = pairs[0],
      last = pairs.at(-2)
    results = null
    warning = 'Searching closed candles…'
    el('matches').hidden = true
    let worker
    try {
      worker = finder = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    } catch {
      warning = 'Search unavailable. Try again.'
      schedule()
      return
    }
    worker.onerror = () => {
      if (finder !== worker) return
      stopSearch()
      warning = 'Search unavailable. Try again.'
      schedule()
    }
    worker.onmessage = ({ data }) => {
      if (finder !== worker || period() !== step) return
      stopSearch()
      warning = ''
      results = { sketch: query, cutoff, start, last, version, all: data.result, matches: [] }
      searchVersion = version
      filterHits()
    }
    worker.postMessage({ query, snapshot }, [pairs.buffer])
  }
  listen(el('sketch-sort'), 'change', filterHits)
  listen(el('sketch-filter'), 'change', filterHits)
  listen(el('sketch-refresh'), 'click', refreshSearch)
  listen(el('sketch-prev'), 'click', () => loadPage(results.page - 1))
  listen(el('sketch-next'), 'click', () => loadPage(results.page + 1))
  function choose(i, continuation = true) {
    const m = results?.matches[i]
    if (!m) return
    if (!previous) previous = chart.viewport()
    chosen = i
    showNext = continuation
    const step = period(),
      n = m.segment.length,
      k = showNext ? m.next.length : 0
    chart.setWindow(m.time - step * 2, m.time + (n + k) * step)
    schedule()
  }
  function runSearch() {
    const map = plot(),
      view = chart.viewport()
    if (
      points.length < 2 ||
      points.at(-1).x - points[0].x < 22 ||
      Math.max(...points.map((a) => a.y)) - Math.min(...points.map((a) => a.y)) < 6
    ) {
      warning = 'Sketch a longer rise or fall from left to right.'
      points = []
      return
    }
    const n = clamp(
      Math.round(
        ((points.at(-1).x - points[0].x) * (view.end - view.start)) / map.width / view.period,
      ),
      6,
      48,
    )
    try {
      requestSearch(sampleSketch(points, n))
    } catch {
      warning = 'Sketch a longer rise or fall.'
      points = []
    }
  }
  function sketch(p) {
    if (!results) {
      hint(warning || '')
      path(
        ctx,
        points.map((q) => [q.x, -q.y]),
        '#245bea',
        3,
      )
      return
    }
    const version = chart.analysisAnchor().version
    if (searchVersion !== version) {
      searchVersion = version
      loadPage(results.page, false)
      if (!results) return
    }
    el('sketch-refresh').hidden = results.version === version
    const { matches, sketch: query } = results
    const step = period(),
      n = query.length
    hint('Dashed line = your sketch')
    el('matches').hidden = false
    el('undo').hidden = previous === null
    const pick = matches[chosen]
    el('future').hidden = !pick?.next.length
    if (pick) {
      const first = pick.segment.at(-1),
        last = pick.next.at(-1)
      el('future').textContent = showNext ? 'Hide next 8' : 'Show next 8'
      el('readout').textContent =
        pick.next.length === 8
          ? money(first) +
            ' → ' +
            money(last) +
            ' · High ' +
            percent(change(first, pick.high)) +
            ' · Low ' +
            percent(change(first, pick.low))
          : pick.next.length + ' of 8 consecutive bars available. Full outcome unavailable.'
    } else
      el('readout').textContent = matches.length
        ? 'Choose a match to view it on the chart.'
        : 'Try a lower similarity or a simpler sketch.'
    el('sketch-position').textContent = results.position
    const cards = el('cards')
    while (cards.children.length > matches.length) cards.lastChild.remove()
    matches.forEach((m, i) => {
      let card = cards.children[i]
      if (!card) {
        card = document.createElement('button')
        card.dataset.match = String(i)
        card.innerHTML =
          '<div class="analysis-head"><b></b><time></time></div><canvas></canvas><div class="card-foot"><span class="change"></span><small></small></div>'
        cards.append(card)
      }
      const selected = chosen === i
      const start = m.time,
        lo = Math.min(...m.segment),
        hi = Math.max(...m.segment)
      const xs = m.segment.map((_, j) => p.x(start + (j + 0.5) * step))
      const col = palette[i]
      card.setAttribute('aria-pressed', String(selected))
      card.querySelector('b').textContent = (100 * m.score).toFixed(1) + '% similar'
      card.querySelector('b').style.color = col
      const day = shortDate(m.time)
      const sameDay = matches.some((other) => other !== m && shortDate(other.time) === day)
      card.querySelector('time').textContent = day + (sameDay ? ' · ' + fmtTime(m.time) : '')
      card.title = fullTime(m.time)
      card.querySelector('small').textContent = selected ? 'Viewing' : 'View ↗'
      const changeLabel = card.querySelector('.change')
      changeLabel.textContent =
        m.next.length === 8 ? horizon() + 'm later ' + percent(m.move) : 'Incomplete'
      changeLabel.style.color = color(m.move)
      const mini = card.querySelector('canvas').getContext('2d'),
        { w, h } = fit(mini)
      const values = m.segment.concat(m.next),
        bottom = Math.min(...values),
        span = Math.max(...values) - bottom
      const xx = (j) => 5 + (j * (w - 10)) / (n + 7)
      const coords = (a, from = 0) =>
        a.map((v, j) => [xx(j + from), h - 5 - ((v - bottom) / span) * (h - 10)])
      mini.fillStyle = color(m.move) + '12'
      mini.fillRect(xx(n - 1), 0, w - xx(n - 1), h)
      path(mini, coords(query.map((v) => lo + v * (hi - lo))), '#315ad3', 1.6, true)
      path(mini, coords(m.segment), '#233953', 1.8)
      if (m.next.length) path(mini, coords([m.segment.at(-1), ...m.next], n - 1), color(m.move), 2)
      if (chosen >= 0 && !selected) return
      const x = p.x(start),
        right = p.x(start + n * step)
      if (right < 0 || x > p.width) return
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, p.width, p.height)
      ctx.clip()
      ctx.fillStyle = col + '16'
      ctx.fillRect(x, 0, right - x, p.height)
      ctx.fillStyle = col
      ctx.fillRect(x, 0, right - x, 3)
      ctx.font = 'bold 11px system-ui'
      ctx.textAlign = 'center'
      const cx = clamp((x + right) / 2, 18, p.width - 18)
      ctx.fillRect(cx - 14, 3, 28, 19)
      ctx.fillStyle = 'white'
      ctx.fillText('#' + (results.page * 3 + i + 1), cx, 16, 26)
      path(
        ctx,
        m.segment.map((v, j) => [xs[j], p.y(v)]),
        '#0c304b',
        1.8,
      )
      path(
        ctx,
        query.map((v, j) => [xs[j], p.y(lo + v * (hi - lo))]),
        '#245bea',
        2.5,
        true,
      )
      if (selected && showNext && m.next.length) {
        ctx.fillStyle = color(m.move) + '13'
        ctx.fillRect(right, 0, p.x(start + (n + m.next.length) * step) - right, p.height)
        path(
          ctx,
          [
            [xs.at(-1), p.y(m.segment.at(-1))],
            ...m.next.map((v, j) => [p.x(start + (n + j + 0.5) * step), p.y(v)]),
          ],
          color(m.move),
          2.7,
        )
      }
      ctx.restore()
    })
  }
  listen(el('cards'), 'click', (e) => {
    const b = e.target.closest('[data-match]')
    if (b) choose(+b.dataset.match)
  })
  listen(el('future'), 'click', () => choose(chosen, !showNext))
  listen(el('undo'), 'click', () => {
    resetView()
    schedule()
  })
  listen(el('redraw'), 'click', () => switchMode('draw'))
  function paint() {
    frame = null
    fit(ctx)
    const p = plot()
    if (!p || mode === 'pan') return
    ctx.textBaseline = 'alphabetic'
    if (mode === 'level') story(p)
    else sketch(p)
  }
  function point(e) {
    const r = canvas.getBoundingClientRect(),
      p = plot()
    return { x: clamp(e.clientX - r.left, 0, p.width), y: clamp(e.clientY - r.top, 0, p.height) }
  }
  function markAt(pt) {
    return marks.find((m) => Math.hypot(m.x - pt.x, m.y - pt.y) < 13)
  }
  const drawing = () => !active && (mode === 'level' || (mode === 'draw' && !results && !finder))
  function stop(e) {
    e.preventDefault()
    e.stopPropagation()
  }
  function move(pt) {
    if (mode === 'level') {
      key = ''
      level = +plot().price(pt.y).toFixed(2)
      highlight = null
    } else if (!points.length || pt.x > points.at(-1).x + 0.2) {
      points.push({ x: pt.x, y: -pt.y })
    }
    schedule()
  }
  function cancel() {
    if (!gesture) return
    if (mode === 'level') {
      level = gesture.old
      key = ''
    } else points = []
    endGesture()
    schedule()
  }
  listen(root, 'pointerdown', (e) => {
    if (!drawing() || e.button !== 0 || !plot()) return
    stop(e)
    if (gesture) {
      cancel()
      return
    }
    if (!e.isPrimary) return
    const pt = point(e)
    root.setPointerCapture(e.pointerId)
    gesture = { id: e.pointerId, start: pt, old: level, hit: mode === 'level' ? markAt(pt) : null }
    if (mode === 'draw') {
      points = []
      warning = ''
    }
    if (!gesture.hit) move(pt)
  })
  listen(root, 'pointermove', (e) => {
    if (!drawing() || !plot()) return
    stop(e)
    const pt = point(e)
    if (!gesture) {
      if (mode === 'level' && e.pointerType === 'mouse') {
        const m = markAt(pt)
        if (m) selectEvent(m.time, true)
      }
      return
    }
    if (e.pointerId !== gesture.id) return
    if (gesture.hit && Math.abs(pt.y - gesture.start.y) < 5) return
    gesture.hit = null
    move(pt)
  })
  listen(root, 'pointerup', (e) => {
    if (gesture?.id !== e.pointerId) return
    stop(e)
    if (gesture.hit) selectEvent(gesture.hit.time, true)
    else {
      move(point(e))
      if (mode === 'draw') runSearch()
    }
    endGesture()
    schedule()
  })
  for (const event of ['pointercancel', 'lostpointercapture'])
    listen(root, event, (e) => {
      if (gesture?.id === e.pointerId) cancel()
    })
  for (const event of ['wheel', 'dblclick'])
    listen(root, event, (e) => {
      if (drawing()) stop(e)
    })
  for (const id of ['level', 'draw', 'pan']) listen(el(id), 'click', () => switchMode(id))
  listen(el('clear-tool'), 'click', () => switchMode('pan'))
  listen(document, 'keydown', (e) => {
    if (e.key === 'Escape' && mode !== 'pan' && !active) {
      if (gesture) cancel()
      else if (previous) {
        resetView()
        schedule()
      } else switchMode('pan')
    }
  })
  return {
    start() {
      for (const id of ['level', 'draw']) el(id).disabled = !enabled(id)
      const id = location.hash.slice(1)
      if (['level', 'draw'].includes(id) && enabled(id)) switchMode(id)
    },
    refresh() {
      if (mode === 'pan') return false
      schedule()
      return true
    },
    reset() {
      if (mode !== 'pan') switchMode('pan')
    },
    destroy() {
      abort.abort()
      endGesture()
      if (frame !== null) cancelAnimationFrame(frame)
      canvas.width = canvas.height = 0
      points = []
      events = []
      marks = []
      stopSearch()
      results = null
    },
  }
}

function navigation(chart) {
  const keys = ['predictiveNavigation', 'reuseHistory', 'blockCache']
  const defaults = chart.performanceOptions()
  let peak = 0
  const panel = el('navigation'),
    controller = new AbortController()
  const on = (id, type, fn) => el(id).addEventListener(type, fn, { signal: controller.signal })
  function sync() {
    peak = 0
    el('peak').textContent = 'Peak 0.0 px'
    const options = chart.performanceOptions()
    for (const name of keys) el(name).checked = options[name]
    // Keep the compact profile for the test harness and deep links.
    el('profile').textContent = keys.map((name) => Number(options[name])).join('')
    const recommended = keys.every((key) => options[key] === defaults[key])
    const state = el('performance-state')
    state.classList.toggle('recommended', recommended)
    state.textContent = recommended
      ? 'Recommended'
      : keys.some((key) => options[key])
        ? 'Custom'
        : 'All off'
    el('motion-details').hidden = !options.predictiveNavigation
    if (!options.predictiveNavigation) el('motion-details').open = false
    el('movement').textContent = '0.0 px'
  }
  function update() {
    // Dragging closes the settings popover. Keep only the peak while it is hidden.
    if (!panel.open && !el('predictiveNavigation').checked) return
    const offset = chart.coordinates()?.offsetPx || 0
    peak = Math.max(peak, Math.abs(offset))
    if (!panel.open || !el('motion-details').open) return
    const peakText = 'Peak ' + peak.toFixed(1) + ' px'
    if (el('peak').textContent !== peakText) el('peak').textContent = peakText
    const text = offset.toFixed(1) + ' px'
    if (el('movement').textContent !== text) {
      el('movement').textContent = text
    }
  }
  for (const name of keys)
    on(name, 'change', () => {
      chart.setPerformance({ [name]: el(name).checked })
      sync()
    })
  on('baseline', 'click', () => {
    chart.setPerformance({ predictiveNavigation: false, reuseHistory: false, blockCache: false })
    sync()
  })
  on('defaults', 'click', () => {
    chart.resetPerformance()
    sync()
  })
  on('navigation', 'toggle', update)
  on('motion-details', 'toggle', update)
  const preset = /^#navigation(?:-([01]{3}))?$/.exec(location.hash)
  if (preset?.[1])
    chart.setPerformance(Object.fromEntries(keys.map((name, i) => [name, preset[1][i] === '1'])))
  panel.open = !!preset
  sync()
  return { update, destroy: () => controller.abort() }
}

shell = workspace()

// Keep the chart alive while switching inspectors. No market data is attached to DOM nodes.
// Contextual help stays outside the scrolling inspector. The same button works
// with a pointer, a keyboard or a single tap.
function installHelp(signal, currentTool) {
  const card = el('help-card')
  let owner = null,
    pinned = false,
    delay
  const on = (node, type, handler, capture = false) =>
    node.addEventListener(type, handler, { signal, capture })
  const guides = {
    kronos: () => [
      [
        'Live forecast',
        'Kronos models 24 paths from 128 closed candles. The dashed line shows their median. Flat means within ±0.05%.',
      ],
      [
        'Test on history',
        'The model cannot see the following 12 candles. Compare its estimate with the final close.',
      ],
      ...(!el('forecast-body').hidden && el('errors').textContent
        ? [['Average price error', el('errors').textContent + ' Baseline uses the starting price.']]
        : [
            [
              'Track live prices',
              'Keep one forecast and compare it with each new close. Resume to calculate again.',
            ],
          ]),
      [
        'Scenario lines',
        'Tap for prices. Thicker paths end close together. Shading covers the middle 80% of paths.',
      ],
    ],
    dejavu: () => [
      [
        'Market Déjà Vu',
        'Green shows the last 32 closed candles in view. Purple shows a similar move from the past, scaled to the same range.',
      ],
      [
        'Inspect a match',
        'Choose a date, show the next eight candles or open the original chart. The percentage measures shape similarity. It does not predict the next move.',
      ],
      ...(enabled('futures')
        ? [['What followed', 'Compare past results with ordinary periods.']]
        : []),
      ...(enabled('draw') ? [['Draw shape', 'Search using your own sketch.']] : []),
    ],
    futures: () => [
      [
        'Parallel Futures',
        'Compare how often the price closed higher eight candles later, after similar moves and across regular periods in the same history. These are past results, not a forecast.',
      ],
      [
        'Historical results',
        'Each path starts at the last matched close. Tap a line to select it in purple, then use View chart. The shaded area covers the middle 80% of all matches at each step.',
      ],
      [
        'All periods · non-overlapping 40-candle samples',
        (!el('views').hidden && el('ordinary').textContent) ||
          'The reference uses unfiltered windows from earlier history.',
      ],
    ],
    draw: () => [
      [
        'Draw to Search',
        'Draw from left to right on the main chart. Lift to find similar shapes in the loaded history. Choose the minimum similarity and sort by date or shape.',
      ],
      [
        'Read a result',
        'The dashed line is your sketch. The shaded area shows up to eight later closes. Returns and extremes use the final matched close as the starting price.',
      ],
    ],
    example: () => [
      [
        'Candle X-Ray',
        'Tap a 5m or 15m candle to see its one-minute candles. Tap a minute for its opening, high, low and closing prices.',
      ],
      [
        'High and low',
        'Times mark the first minute each extreme was reached. Missing minutes or two extremes in one minute can make their order unknown.',
      ],
    ],
    level: () => [
      [
        'Level Story',
        'Move the line or tap a price. Select a marker to inspect a reaction. Open X-Ray to see what happened inside the candle.',
      ],
      [
        'Confirmation',
        'Only visible candles count. A reaction needs the next close to confirm it. ' +
          el('rule').textContent,
      ],
    ],
    agent: () => [
      [
        'Copy options',
        'Copy or save the visible candles, or select a range by tapping or dragging. Selection locks a snapshot. Clear it to use the current view again.',
      ],
      [
        'Local only',
        'This tool sends nothing automatically. Times use UTC milliseconds. Closed candles may receive later corrections.',
      ],
    ],
    guide: () => [
      [
        'Chart tools',
        'Drag to move through history. Pinch or scroll to zoom. Go live returns to the newest candle. Choose a tool to open it, then close its panel to return to the chart.',
      ],
    ],
    settings: () => [
      [
        'Reuse chart background',
        'Redraw only what changed when moving the cursor or updating the latest candle.',
      ],
      ['Faster scrolling', 'Cache groups of candles to speed up large views.'],
      [
        'Predict drag motion',
        'Briefly anticipate the next pointer position. Only the chart position changes. Prices and selections stay exact.',
      ],
    ],
  }
  function close() {
    clearTimeout(delay)
    owner?.setAttribute('aria-expanded', 'false')
    owner?.removeAttribute('aria-describedby')
    card.hidden = true
    pinned = false
    owner = null
  }
  function show(button) {
    close()
    const key = button.dataset.info === 'tool' ? currentTool() : button.dataset.info
    const items = guides[key]?.()
    if (!items) return
    owner = button
    owner.setAttribute('aria-expanded', 'true')
    owner.setAttribute('aria-describedby', card.id)
    card.replaceChildren()
    for (const [title, body] of items) {
      const heading = document.createElement('strong'),
        copy = document.createElement('p')
      heading.textContent = title
      copy.textContent = body
      card.append(heading, copy)
    }
    card.hidden = false
    card.scrollTop = 0
    const box = button.getBoundingClientRect()
    const above = box.top - 14,
      below = innerHeight - box.bottom - 14
    const up = above > below
    card.style.maxHeight = Math.max(90, up ? above : below) + 'px'
    card.style.left =
      Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, box.left - card.offsetWidth / 2)) +
      'px'
    card.style.top = (up ? box.top - card.offsetHeight - 6 : box.bottom + 6) + 'px'
  }
  function leave() {
    clearTimeout(delay)
    if (!pinned) delay = setTimeout(close, 150)
  }
  for (const button of document.querySelectorAll('button[data-info]')) {
    on(button, 'pointerenter', (e) => {
      if (e.pointerType === 'mouse' && !pinned) show(button)
    })
    on(button, 'pointerleave', leave)
    on(button, 'click', () => {
      if (owner === button && pinned) return close()
      show(button)
      pinned = true
    })
  }
  on(card, 'pointerenter', () => clearTimeout(delay))
  on(card, 'pointerleave', leave)
  const outside = (e) => {
    if (owner && !owner.contains(e.target) && !card.contains(e.target)) close()
  }
  on(document, 'pointerdown', outside, true)
  on(document, 'focusin', outside)
  on(
    window,
    'keydown',
    (e) => {
      if (e.key === 'Escape' && owner) {
        e.stopImmediatePropagation()
        e.preventDefault()
        close()
      }
    },
    true,
  )
  on(window, 'resize', close)
  on(el('inspector'), 'scroll', close)
  on(el('navigation'), 'scroll', close)
  on(signal, 'abort', close)
  return close
}

function workspace() {
  const inspector = el('inspector'),
    dock = el('dock'),
    nav = el('navigation')
  const listeners = new AbortController()
  const on = (node, type, fn) => node.addEventListener(type, fn, { signal: listeners.signal })
  let tool = '',
    forecast,
    exporter,
    previousPrice = '',
    folded = false
  const closeHelp = installHelp(listeners.signal, () => tool)
  const info = {
    example: 'lens',
    level: 'story',
    draw: 'matches',
    dejavu: 'memory',
    futures: 'memory',
    agent: 'export-panel',
    kronos: 'prediction',
    guide: 'catalog',
  }
  const presets = {
    '#dejavu': 'dejavu',
    '#futures': 'futures',
    '#kronos': 'kronos',
    '#replay': 'kronos',
    '#guide': 'guide',
    '#agent': 'agent',
  }
  const historyMode = (id) => id === 'dejavu' || id === 'futures'
  let generation = 0
  function kronosBusy(title, detail) {
    const banner = el('kronos-busy')
    banner.hidden = !title
    if (title) {
      banner.querySelector('strong').textContent = title
      banner.querySelector('small').textContent = detail
    }
  }
  async function activate(id) {
    const ticket = ++generation
    if (id === 'agent') {
      const controls = el('export-panel')
      controls.textContent = 'Loading export controls…'
      try {
        const { mountAgent } = await import('./agent.js')
        if (ended || ticket !== generation || tool !== id) return
        controls.replaceChildren()
        exporter = mountAgent(chart, el('stage'), controls, { viewInToolbar: true })
      } catch {
        if (!ended && ticket === generation)
          controls.textContent = 'Export unavailable on this server.'
      }
      return
    }
    const historical = historyMode(id)
    if (historical) {
      el('memory').hidden = false
      for (const name of ['actions', 'back-source', 'views']) el(name).hidden = true
      el('asof').textContent = 'Checking closed bars…'
    } else {
      el('retry').hidden = true
      el('run-state').textContent = 'Loading model controls…'
      kronosBusy('Starting Kronos…', 'Loading model controls')
    }
    try {
      const module = await import('./analog.js')
      if (ended || ticket !== generation || tool !== id) return
      if (historical) {
        historyTools = module.historyPanel(chart, () => tools.reset())
        historyTools.view(id === 'dejavu' ? 'compare' : 'parallel')
      } else {
        forecast = module.scenarioPanel(chart, kronosBusy)
        forecast.open(location.hash === '#replay')
      }
    } catch {
      if (!ended && generation === ticket) {
        if (!historical) kronosBusy()
        el(historical ? 'asof' : 'run-state').textContent =
          'Tool unavailable. Close and retry on the full demo server.'
      }
    }
  }
  function show(id) {
    if (id && !enabled(id)) return
    if (historyMode(id) || id === 'draw') spot?.expand()
    const changed = tool !== id
    if (changed) {
      closeHelp()
      generation++
      if (tool === 'kronos') kronosBusy()
      exporter?.destroy()
      exporter = null
      if (forecast) {
        forecast.close()
        forecast.destroy()
        forecast = null
      }
      if (historyTools && !historyMode(id)) {
        if (!el('back-source').hidden) el('back-source').click()
        historyTools.destroy()
        historyTools = null
      }
    }
    tool = id
    inspector.hidden = !id
    for (const node of dockButtons) {
      if (node.id !== 'pan' && node.id !== 'draw' && node.id !== 'level')
        node.setAttribute(
          'aria-pressed',
          String(
            node.id === id ||
              (node.id === 'patterns' && (historyMode(id) || id === 'draw')) ||
              (node.id === 'more' && ['dejavu', 'futures', 'draw', 'level', 'agent'].includes(id)),
          ),
        )
    }
    el('agent').setAttribute('aria-expanded', String(id === 'agent'))
    el('pan').classList.toggle('passive', Boolean(id))
    el('guide').setAttribute('aria-expanded', String(id === 'guide'))
    for (const panel of new Set(Object.values(info))) {
      el(panel).classList.toggle('inactive', info[id] !== panel)
    }
    if (!id) return
    const b = el(id)
    const patterns = historyMode(id) || id === 'draw'
    el('pattern-tabs').hidden =
      !patterns || el('pattern-tabs').querySelectorAll('button:not([hidden])').length < 2
    for (const [key, target] of [
      ['compare', 'dejavu'],
      ['parallel', 'futures'],
      ['sketch-tab', 'draw'],
    ])
      el(key).setAttribute('aria-pressed', String(id === target))
    el('draw-prompt').hidden = id !== 'draw'
    el('tool-name').textContent = patterns ? 'Pattern Search' : b.dataset.title || 'Chart tools'
    el('catalog').hidden = id !== 'guide'
    el('intro')
      .querySelector('.info')
      .setAttribute('aria-label', 'About ' + el('tool-name').textContent)
    el('prediction').hidden = id !== 'kronos'
    el('export-panel').hidden = id !== 'agent'
    if (changed) inspector.scrollTop = 0
    if (changed && (id === 'agent' || id === 'kronos' || (historyMode(id) && !historyTools)))
      activate(id)
    if (historyMode(id)) historyTools?.view(id === 'dejavu' ? 'compare' : 'parallel')
  }
  function reset() {
    tools.reset()
    dismiss()
    show('')
  }
  function open(id) {
    if (historyMode(id) && historyMode(tool)) return show(id)
    reset()
    show(id)
  }
  function hideTip() {
    el('tip').hidden = true
  }
  on(el('guide'), 'click', () => (tool === 'guide' ? reset() : open('guide')))
  const patternEntry = ['dejavu', 'futures', 'draw'].find(enabled)
  if (patternEntry) {
    el('patterns').hidden = false
    on(el('patterns'), 'click', () => {
      if (historyMode(tool) || tool === 'draw') return reset()
      el(patternEntry).click()
    })
  }
  if (enabled('agent')) {
    el('copy-group').hidden = false
    const status = el('copy-status')
    let timer,
      request = 0
    function feedback(message) {
      clearTimeout(timer)
      status.textContent = message
      timer = setTimeout(() => {
        status.textContent = ''
      }, 3500)
    }
    on(listeners.signal, 'abort', () => {
      request++
      clearTimeout(timer)
      status.textContent = ''
    })
    on(el('copy-view'), 'click', async () => {
      const ticket = ++request
      const snapshot = import('./agent.js').then(({ readView }) => {
        if (ticket !== request) return
        const data = readView(chart)
        if (!data.count) throw Error('No visible candles to copy.')
        return data
      })
      try {
        // Start the clipboard operation inside the tap, even on a cold module load.
        const clipboard = navigator.clipboard
        if (clipboard?.write && window.ClipboardItem) {
          const text = snapshot.then((data) => {
            if (!data) throw Error('Cancelled')
            return new Blob([JSON.stringify(data, null, 2)], { type: 'text/plain' })
          })
          text.catch(() => {}) // A denied clipboard may never consume the item.
          await clipboard.write([new ClipboardItem({ 'text/plain': text })])
        } else {
          const data = await snapshot
          if (!data) return
          await clipboard.writeText(JSON.stringify(data, null, 2))
        }
        const data = await snapshot
        if (ticket === request)
          feedback('Copied ' + data.count + (data.count === 1 ? ' candle' : ' candles') + ' · JSON')
      } catch {
        const message = await snapshot.then(
          () => 'Clipboard unavailable. Open ▾ and use Save JSON.',
          (e) =>
            e instanceof RangeError || e.message === 'No visible candles to copy.'
              ? e.message
              : 'Copy unavailable. Try again.',
        )
        if (ticket === request) feedback(message)
      }
    })
  }
  el('guide').hidden = !patternEntry && !['example', 'level', 'kronos'].some(enabled)
  el('parallel').hidden = !enabled('futures')
  el('compare').hidden = el('reveal').hidden = !enabled('dejavu')
  el('sketch-tab').hidden = !enabled('draw')
  const catalog = {
    example: ['Candle X-Ray', 'See the minutes inside a candle'],
    kronos: ['Kronos', 'Forecast prices or test on history'],
    level: ['Level Story', 'See reactions to a price level'],
  }
  if (patternEntry)
    catalog[patternEntry] = [
      'Pattern Search',
      enabled('draw') && historyMode(patternEntry)
        ? 'Match the chart or draw a shape'
        : patternEntry === 'draw'
          ? 'Find a shape you sketch'
          : 'Find similar moves in history',
    ]
  const dockButtons = [...dock.querySelectorAll('button')]
  for (const b of dockButtons) {
    if (b.id === 'more') continue
    if (b.id === 'patterns' ? !patternEntry : !enabled(b.id)) {
      b.hidden = b.disabled = true
      continue
    }
    b.setAttribute('aria-label', b.dataset.title)
    b.setAttribute('aria-description', b.dataset.tip)
    const tooltip = () => {
      if (!dock.contains(b)) return
      const t = el('tip'),
        title = document.createElement('b'),
        rect = b.getBoundingClientRect()
      title.textContent = b.dataset.title
      t.replaceChildren(title, b.dataset.tip)
      t.hidden = false
      t.style.left = rect.right + 12 + 'px'
      t.style.top =
        Math.max(
          5,
          Math.min(innerHeight - t.offsetHeight - 5, rect.top + (rect.height - t.offsetHeight) / 2),
        ) + 'px'
    }
    on(b, 'pointerenter', (e) => {
      if (e.pointerType === 'mouse') tooltip()
    })
    on(b, 'focus', () => {
      if (b.matches(':focus-visible')) tooltip()
    })
    for (const type of ['blur', 'pointerleave', 'click']) on(b, type, hideTip)
  }
  for (const id of [patternEntry, 'level', 'example', 'kronos']) {
    if (!id || !enabled(id)) continue
    const b = el(id),
      item = document.createElement('button')
    const text = document.createElement('span'),
      title = document.createElement('b'),
      tip = document.createElement('small')
    title.textContent = catalog[id][0]
    tip.textContent = catalog[id][1]
    text.append(title, tip)
    item.dataset.tool = id
    item.append(b.querySelector('svg').cloneNode(true), text)
    el('catalog').append(item)
    on(item, 'click', () => {
      if (!b.disabled) b.click()
    })
  }
  // Move the same controls so a menu visit never interrupts analysis or changes the view.
  el('multi').hidden = !extensions.size
  const compact = matchMedia('(max-width: 700px), (max-height: 525px)')
  const menu = el('mobile-tools')
  const more = el('more')
  const extras = [el('patterns'), el('level'), el('multi'), el('copy-group')]
  function placeTools() {
    menu.hidePopover?.()
    hideTip()
    more.hidden = !compact.matches || extras.every((b) => b.hidden)
    if (compact.matches) menu.append(...extras)
    else {
      more.before(el('patterns'), el('level'))
      el('edge').after(el('copy-group'))
      el('fold').after(el('multi'))
    }
  }
  placeTools()
  on(compact, 'change', placeTools)
  on(menu, 'click', (event) => {
    if (event.target.closest('button:not(#copy-view), a')) menu.hidePopover()
  })
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && menu.matches(':popover-open')) {
        event.stopPropagation()
        menu.hidePopover()
      }
    },
    { capture: true, signal: listeners.signal },
  )
  on(dock, 'scroll', hideTip)
  for (const id of ['dejavu', 'futures', 'kronos', 'agent'])
    on(el(id), 'click', () => (tool === id ? reset() : open(id)))
  on(el('close-panel'), 'click', () => {
    if (tool === 'example' && el('level').getAttribute('aria-pressed') === 'true') dismiss()
    else reset()
  })
  on(el('pan'), 'click', () => show(''))
  on(el('sketch-tab'), 'click', () => {
    if (tool !== 'draw' && !el('draw').disabled) el('draw').click()
  })
  on(el('reveal'), 'click', () => {
    if (matchMedia('(max-height: 525px)').matches) inspector.scrollTop = 0
    historyTools?.view(el('reveal').getAttribute('aria-pressed') === 'true' ? 'compare' : 'reveal')
  })
  for (const id of ['parallel', 'compare'])
    on(el(id), 'click', () => {
      if (!el('back-source').hidden && historyTools) el('back-source').click()
      open(id === 'parallel' ? 'futures' : 'dejavu')
      inspector.scrollTop = 0
    })
  on(el('fold'), 'click', () => {
    folded = !folded
    dock.hidden = folded
    el('fold').setAttribute('aria-expanded', String(!folded))
  })
  on(el('settings'), 'click', () => {
    nav.open = !nav.open
  })
  on(nav, 'toggle', () => {
    closeHelp()
    el('settings').setAttribute('aria-expanded', String(nav.open))
  })
  on(document, 'pointerdown', (e) => {
    if (
      !nav.contains(e.target) &&
      !el('settings').contains(e.target) &&
      !el('help-card').contains(e.target)
    )
      nav.open = false
  })
  const fs = el('full')
  function fsState() {
    const expanded =
      !!document.fullscreenElement || document.documentElement.classList.contains('focus')
    fs.title = expanded ? 'Exit full screen' : 'Full screen'
    fs.setAttribute('aria-label', fs.title)
    fs.setAttribute('aria-pressed', String(expanded))
    el('leave').hidden = !document.documentElement.classList.contains('focus')
  }
  on(document, 'fullscreenchange', fsState)
  on(fs, 'click', async () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    try {
      await document.documentElement.requestFullscreen()
    } catch {
      document.documentElement.classList.add('focus')
      fsState()
    }
  })
  on(el('leave'), 'click', () => {
    document.documentElement.classList.remove('focus')
    fsState()
  })
  on(document, 'keydown', (e) => {
    if (e.key !== 'Escape' || exporter?.selecting) return
    hideTip()
    nav.open = false
    if (!el('leave').hidden) el('leave').click()
    if (!['level', 'draw', 'example'].includes(tool)) reset()
  })
  const orders = new MutationObserver(() => {
    if (!el('lens').hidden) show('example')
    else if (el('level').getAttribute('aria-pressed') === 'true') show('level')
    else if (el('draw').getAttribute('aria-pressed') === 'true') show('draw')
    else if (['level', 'draw', 'example'].includes(tool)) show('')
  })
  for (const id of ['level', 'draw', 'lens'])
    orders.observe(el(id), { attributes: true, attributeFilter: ['aria-pressed', 'hidden'] })

  if (presets[location.hash]) show(presets[location.hash])
  return {
    refresh() {
      const { step, cutoff } = chart.analysisAnchor()
      const last = chart.inspect(cutoff) || chart.inspect(cutoff - step)
      const value = last ? money(last.close) : ''
      if (previousPrice !== value) {
        previousPrice = value
        el('price').textContent = value
        el('price').style.color = last && last.open > last.close ? '#c64339' : '#087d67'
      }
      exporter?.refresh()
      forecast?.refresh()
    },
    closeExport() {
      if (tool === 'agent') reset()
    },
    destroy() {
      menu.hidePopover?.()
      exporter?.destroy()
      orders.disconnect()
      listeners.abort()
      forecast?.destroy()
      kronosBusy()
    },
  }
}

// This adapter is scoped to the home page. Both sources are public spot klines.
// The trade count is the per-minute revision, independent of arrival order.
function spotFeed(chart, notify) {
  const minute = 60000
  const history = new Map()
  let socket, retry, watch, poll, loader, attempts = 0
  let target = 3000, expanding = false
  let ready = false, live = false, stopped = false, latest = 0, fetching = false
  const controller = new AbortController()
  const status = el('status')
  const alternate = document.createElement('a')
  alternate.href = '/live'
  alternate.textContent = 'Open BTC/USD'
  alternate.hidden = true
  status.after(alternate)
  function candle(time, o, h, l, c, revision) {
    if (!Number.isSafeInteger(time) || time <= 0 || time % minute ||
        !Number.isSafeInteger(revision) || revision < 0 ||
        ![o,h,l,c].every(x => typeof x === 'string' && Number.isFinite(+x) && +x > 0) ||
        +l > Math.min(+o,+c) || +h < Math.max(+o,+c)) throw Error('Bad BTCUSDT minute')
    return {time, open:+o, high:+h, low:+l, close:+c, revision}
  }
  function remember(row) {
    const old = history.get(row.time)
    if (old && row.revision <= old.revision) return false
    if (history.size >= 20000 && !old) {
      let first = Infinity
      for (const t of history.keys()) if (t < first) first = t
      if (row.time < first) return false
      history.delete(first)
    }
    history.set(row.time, row)
    latest = Math.max(latest, row.time)
    return true
  }
  function snapshot() {
    chart.setHistory(Array.from(history.values()).sort((a,b) => a.time - b.time))
  }
  function updateStatus() {
    if (stopped) return
    if (ready && (!live || status.dataset.ok !== 'true')) notify('streaming')
    else notify(attempts ? 'reconnecting' : 'connecting')
    if (!live || !ready) {
      status.dataset.ok = 'false'
      status.textContent = ready ? 'Snapshot' : attempts ? 'Retrying' : 'Connecting'
    }
    alternate.hidden = ready || !attempts
    el('feed').textContent = ready && live ? 'Binance · WebSocket' : 'Binance · Spot'
  }
  async function read(limit, end) {
    const url = new URL('https://data-api.binance.vision/api/v3/klines')
    url.search = new URLSearchParams({symbol:'BTCUSDT', interval:'1m', limit})
    if (end != null) url.searchParams.set('endTime', end)
    const response = await fetch(url, {
      credentials:'omit', cache:'no-store', redirect:'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    })
    if (!response.ok) throw Error('History unavailable')
    const rows = await response.json()
    if (!Array.isArray(rows) || !rows.length || rows.length > limit) throw Error('Invalid history')
    return rows.map(r => candle(r[0],r[1],r[2],r[3],r[4],r[8]))
  }
  async function older() {
    // Load up to 20k minutes once, in batches to avoid resetting an active gesture per page.
    if (stopped || expanding || !ready || history.size >= target) return
    expanding = true
    try {
      let first = Math.min(...history.keys())
      for (let n = 0; !stopped && n < 20 && history.size < target; n++) {
        const rows = await read(1000, first - 1)
        if (stopped || rows.at(-1).time >= first) return
        for (const row of rows) remember(row)
        first = rows[0].time
        if (n === 1 || history.size >= target || rows.length < 1000) snapshot()
        if (rows.length < 1000) break
      }
    } catch { if (!stopped) snapshot() }
    finally { expanding = false }
  }
  async function refresh() {
    if (stopped || fetching) return
    clearTimeout(poll)
    fetching = true
    try {
      const rows = await read(ready ? Math.min(1000, Math.max(4, Math.ceil((Date.now()-latest)/minute)+3)) : 1000)
      if (stopped) return
      for (const row of rows) if (remember(row) && ready) chart.push(row)
      if (!ready) {
        snapshot()
        ready = true
        loader = setTimeout(older, 250)
      }
      updateStatus()
    } catch {
      if (!stopped && !ready) {
        status.textContent = 'Unavailable'
        alternate.hidden = false
      }
    } finally {
      fetching = false
      if (!stopped && (!ready || !live)) poll = setTimeout(refresh, 15000)
    }
  }
  function open() {
    if (stopped) return
    let ws
    try {
      ws = socket = new WebSocket('wss://data-stream.binance.vision/ws/btcusdt@kline_1m')
    } catch {
      attempts++
      retry = setTimeout(open, 30000)
      updateStatus()
      return
    }
    function recover() {
      if (stopped || socket !== ws) return
      socket = null
      clearTimeout(watch)
      ws.onmessage = ws.onclose = ws.onerror = null
      ws.close()
      live = false
      retry = setTimeout(open, Math.min(30000, 1000 * 2 ** Math.min(5, attempts++)))
      updateStatus()
      if (!fetching && !poll) poll = setTimeout(refresh, 3500)
    }
    function arm() {
      clearTimeout(watch)
      watch = setTimeout(recover, 18000)
    }
    arm()
    ws.onclose = ws.onerror = recover
    ws.onmessage = e => {
      if (stopped || socket !== ws) return
      try {
        const msg = JSON.parse(e.data), k = msg.k
        if (msg.e !== 'kline' || msg.s !== 'BTCUSDT' || k.s !== msg.s || k.i !== '1m') return
        const row = candle(k.t,k.o,k.h,k.l,k.c,k.n)
        const catchUp = ready && (!live || row.time > latest + minute)
        arm()
        live = true
        attempts = 0
        if (ready) { clearTimeout(poll); poll = null }
        if (catchUp) refresh()
        if (remember(row) && ready) chart.push(row)
        if (status.dataset.ok !== 'true' && ready) updateStatus()
      } catch { recover() }
    }
  }
  refresh()
  open()
  function destroy() {
    stopped = true
    controller.abort()
    for (const timer of [retry,watch,poll,loader]) clearTimeout(timer)
    if (socket) {
      socket.onclose = socket.onerror = socket.onmessage = null
      socket.close()
    }
    history.clear()
    alternate.remove()
  }
  return {
    destroy,
    expand() {
      target = 20000
      if (ready) older()
    },
  }
}
