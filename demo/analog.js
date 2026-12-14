const el = (id) => document.getElementById(id)
import { shortDate, fullTime, clockTime } from '../src/render.js'
// Elapsed time since the first candle in the match. The clock is independent of the viewport.
export function elapsed(time, now) {
  const minutes = Math.floor((now - time) / 60000)
  if (minutes < 0) return shortDate(time)
  if (!minutes) return 'just now'
  const [count, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : minutes < 10080
          ? [Math.floor(minutes / 1440), 'day']
          : [Math.floor(minutes / 10080), 'week']
  return count + ' ' + unit + (count === 1 ? '' : 's') + ' ago'
}
const pct = (n) => (n > 0 ? '+' : '') + n.toFixed(3) + '%'
const similarity = (m) => (m.score * 100).toFixed(1) + '%'
const purple = '#6436c0'
const colors = ['#087f77', '#d07428', '#2957cf', '#c54371', '#6b9a31', '#2498bf', '#8a65ca']

function drawing(id) {
  const canvas = el(id),
    w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return null
  const d = devicePixelRatio || 1
  canvas.width = Math.round(w * d)
  canvas.height = Math.round(h * d)
  const ctx = canvas.getContext('2d')
  ctx.scale(d, d)
  ctx.font = '11px system-ui'
  function line(points, color, width = 1, fill = false) {
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(x, y)
    if (fill) {
      ctx.fillStyle = color
      ctx.fill()
    } else {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke()
    }
  }
  function dot([x, y], color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, 3.5, 0, 2 * Math.PI)
    ctx.fill()
  }
  function text(x, y, s, align = 'left') {
    ctx.textAlign = align
    ctx.fillStyle = '#566c87'
    ctx.fillText(s, x, y)
  }
  return { w, h, line, dot, text }
}
function compare(query, m, reveal) {
  const surface = drawing('contour')
  if (!surface) return
  const { w, h, line, dot, text } = surface
  function normalize(a, extra = []) {
    const min = Math.min(...a),
      span = Math.max(...a) - min
    return [...a, ...extra].map((v) => (v - min) / span)
  }
  const a = normalize(query),
    b = normalize(m.segment, reveal ? m.next : [])
  const lo = Math.min(...b),
    hi = Math.max(...b)
  const x = (i) => 6 + ((w - 12) * i) / (b.length - 1)
  const xy = (v, i) => [x(i), 9 + ((hi - v) / (hi - lo)) * (h - 40)]
  if (reveal) {
    line(
      [
        [x(31), 0],
        [w, 0],
        [w, h - 21],
        [x(31), h - 21],
      ],
      '#f1ecff',
      0,
      true,
    )
    text(w - 3, h - 4, '+8', 'right')
  }
  for (let i = 0; i < 4; i++) {
    const y = 9 + ((h - 40) * i) / 3
    line(
      [
        [0, y],
        [w, y],
      ],
      '#e6edf6',
    )
  }
  line(a.map(xy), '#0a977e', 2.3)
  line(b.map(xy), purple, 2)
  dot(xy(b[31], 31), purple)
  if (reveal) dot(xy(b[39], 39), purple)
  text(4, h - 4, '1')
  text(x(31), h - 4, '32', 'right')
}
function fan(result, selected) {
  const surface = drawing('fan')
  if (!surface) return []
  const { w, h, line, dot, text } = surface
  const { matches, stats } = result
  const ids = matches.slice(0, 7).map((_, i) => i)
  if (!ids.includes(selected)) ids.push(selected)
  // Unshown extremes must not flatten the visible paths. Keep the full band in range.
  const values = [...ids.flatMap((i) => matches[i].path), ...stats.band.flat()]
  const min = Math.min(...values),
    max = Math.max(...values)
  const lo = min === max ? -0.001 : min
  const hi = min === max ? 0.001 : max
  const x = (i) => 58 + (i * (w - 67)) / 8
  const y = (v) => 11 + ((h - 44) * (hi - v)) / (hi - lo)
  const path = (vs) => vs.map((v, i) => [x(i), y(v)])
  for (const v of new Set([lo, hi, 0])) {
    line(
      [
        [x(0), y(v)],
        [x(8), y(v)],
      ],
      v ? '#dde6f2' : '#9cb1cb',
    )
    if (!v || Math.abs(y(v) - y(0)) > 14) text(52, y(v) + 4, v ? v.toFixed(3) + '%' : '0%', 'right')
  }
  for (let i = 0; i <= 8; i += 2) text(x(i), h - 4, i ? '+' + i : 'Start', 'center')
  const band = (j) => path(stats.band.map((row) => row[j]))
  line([...band(0), ...band(2).reverse()], '#dce7ffb0', 0, true)
  const lines = ids.map((i) => ({ i, points: path(matches[i].path) }))
  for (const { i, points } of lines) {
    if (i !== selected) line(points, colors[i] + 'aa', 1.5)
  }
  const focus = lines.find((l) => l.i === selected).points
  line(focus, purple, 2.6)
  dot(focus.at(-1), purple)
  return lines
}

export function historyPanel(chart, reset) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  const abort = new AbortController()
  const on = (id, event, fn) => el(id).addEventListener(event, fn, { signal: abort.signal })
  let restoreTime = null
  let key = '',
    seq = 0,
    timer = null,
    result = null,
    chosen = 0,
    lines = [],
    source = null,
    anchor
  let mode =
    location.hash === '#futures' ? 'parallel' : location.hash === '#dejavu' ? 'compare' : ''
  el('memory').hidden = false
  function paint() {
    if (!mode || !result?.matches.length || source) return
    const m = result.matches[chosen]
    if (mode !== 'parallel') compare(result.query, m, mode === 'reveal')
    lines = mode === 'parallel' && el('paths').open ? fan(result, chosen) : []
  }
  on('paths', 'toggle', () => {
    paint()
    if (el('paths').open) el('paths').scrollIntoView({ block: 'nearest' })
  })
  function labelMatch() {
    const m = result?.matches[chosen]
    if (!m || source) return
    const n = result.stats.n
    const stamp = fullTime(m.time)
    el('past').title = el('asof').title = stamp
    const text =
      (mode ? '' : ages[chosen] + ' · ') +
      n +
      (n === 1 ? ' match · ' : ' matches · ') +
      anchor.step / 60000 +
      'm'
    if (el('asof').textContent !== text) el('asof').textContent = text
  }
  let ages = []
  function refreshTimes() {
    if (!result?.matches.length || source) return
    // The accelerated demo has its own clock and can run ahead of UTC.
    const now = anchor.symbol === 'TEST/USD' ? result.cutoff : Date.now()
    ages = result.matches.map((m) => elapsed(m.time, now))
    for (const option of el('past').options) {
      const i = Number(option.value)
      const label = ages[i] + ' · ' + similarity(result.matches[i])
      if (option.text !== label) option.text = label
    }
    labelMatch()
  }
  on('match-when', 'toggle', () => {
    if (el('match-when').open) el('match-when').scrollIntoView({ block: 'nearest' })
  })
  const clock = setInterval(refreshTimes, 60000)
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) refreshTimes()
    },
    { signal: abort.signal },
  )
  function update() {
    const m = result?.matches[chosen]
    const ready = !!m && !source
    el('back-source').hidden = !source
    el('actions').hidden = !ready || mode === 'parallel'
    el('views').hidden = !ready || !mode
    el('views').classList.toggle('single', mode !== 'parallel')
    el('fan-panel').hidden = mode !== 'parallel'
    el('reveal').setAttribute('aria-pressed', String(mode === 'reveal'))
    el('reveal').textContent = mode === 'reveal' ? 'Hide next 8 candles' : 'Show next 8 candles'
    if (!ready) el('asof').removeAttribute('title')
    if (source) {
      el('asof').title = fullTime(source.time)
      el('asof').textContent = 'Past match · ' + shortDate(source.time) + ' · 40 candles'
      return
    }
    if (!ready) {
      el('asof').textContent = result?.reason || 'Checking closed bars…'
      return
    }
    const { stats: s, baseline: b } = result
    labelMatch()
    el('past').value = String(chosen)
    el('match-date').textContent = shortDate(m.time)
    el('cut').textContent =
      'Match starts ' +
      fullTime(m.time) +
      '\nQuery ends ' +
      fullTime(result.cutoff) +
      '\nSimilarity measures shape only.'
    const minutes = (8 * anchor.step) / 60000
    const horizon = minutes % 60 ? minutes + ' min' : minutes / 60 + ' hours'
    el('endpoint').textContent =
      mode === 'compare' ? '' : 'After ' + horizon + '  ' + pct(m.path.at(-1))
    el('rise-title').textContent = 'How often was price higher ' + horizon + ' later?'
    for (const [name, stats] of [
      ['match', s],
      ['base', b],
    ]) {
      const rate = (100 * stats.up) / stats.n
      el(name + '-rate').textContent = Number(rate.toFixed(1)) + '%'
      el(name + '-bar').style.width = rate + '%'
      el(name + '-rate').title = stats.up + ' of ' + stats.n + ' periods'
    }
    el('up').textContent = s.up + ' rose'
    el('down').textContent = s.down + ' fell'
    el('flat').textContent = s.flat + ' unchanged'
    el('flat').hidden = !s.flat
    el('ordinary').textContent =
      'Median change after matches ' +
      pct(s.median) +
      '. ' +
      'Reference · ' +
      b.n +
      ' windows · ↑ ' +
      b.up +
      ' ↓ ' +
      b.down +
      ' flat ' +
      b.flat +
      ' · median ' +
      pct(b.median)
    paint()
  }
  function refresh() {
    const next = chart.analysisAnchor()
    if (source) {
      if (next.step === anchor.step && next.symbol === anchor.symbol && !chart.viewport().follow)
        return
      source = null
    }
    const token = JSON.stringify(next)
    if (key === token) return
    const same =
      anchor?.step === next.step &&
      anchor.symbol === next.symbol &&
      anchor.cutoff <= next.cutoff &&
      !!chart.viewport().follow
    key = token
    anchor = next
    const id = ++seq
    clearTimeout(timer)
    if (!same || !result?.matches.length) {
      if (!el('views').hidden) el('memory').style.minHeight = el('memory').offsetHeight + 'px'
      result = null
      update()
    }
    timer = setTimeout(() => {
      const snapshot = chart.closedHistory()
      if (JSON.stringify(chart.analysisAnchor()) !== token) return refresh()
      worker.postMessage({ id, snapshot }, [snapshot.pairs.buffer])
    }, 90)
  }
  worker.onmessage = ({ data }) => {
    if (data.id !== seq || source || key !== JSON.stringify(chart.analysisAnchor())) return
    restoreTime ??= result?.matches[chosen]?.time
    result = data.result
    el('memory').style.minHeight = ''
    // Keep the fan in similarity order. The menu uses the original ranks as values.
    const matches = result.matches
    const recent = matches.map((_, i) => i).sort((a, b) => matches[b].time - matches[a].time)
    chosen = recent.find((i) => matches[i].time === restoreTime) ?? recent[0] ?? 0
    restoreTime = null
    el('past').replaceChildren(
      ...recent.map((i) => {
        const option = new Option('', i)
        option.title = fullTime(matches[i].time)
        return option
      }),
    )
    refreshTimes()
    update()
  }
  worker.onerror = () => {
    result = { matches: [], reason: 'Historical analysis unavailable' }
    update()
  }
  on('past', 'change', () => {
    chosen = Number(el('past').value)
    update()
  })
  function point(e) {
    const rect = el('fan').getBoundingClientRect()
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top
    let best = 18,
      pick = chosen
    for (const { i, points } of lines) {
      for (let j = 1; j < points.length; j++) {
        const [ax, ay] = points[j - 1],
          [bx, by] = points[j]
        if (x < ax || x > bx) continue
        const distance = Math.abs(y - ay - ((by - ay) * (x - ax)) / (bx - ax))
        if (distance < best) {
          best = distance
          pick = i
        }
      }
    }
    if (chosen !== pick) {
      chosen = pick
      update()
    }
  }
  on('fan', 'pointermove', point)
  on('fan', 'pointerdown', point)
  on('source', 'click', () => {
    const time = result.matches[chosen].time
    reset()
    source = { time, view: chart.viewport() }
    seq++
    clearTimeout(timer)
    chart.select(null)
    chart.setWindow(time, time + 40 * anchor.step)
    update()
    el('stage').scrollIntoView({ block: 'nearest' })
  })
  on('back-source', 'click', () => {
    restoreTime = source.time
    const { start, end, follow } = source.view
    source = null
    reset()
    chart.setWindow(start, end, follow)
    key = ''
    update()
    refresh()
  })
  const observer = new ResizeObserver(paint)
  observer.observe(el('memory'))
  refresh()
  return {
    refresh,
    view(next) {
      mode = next
      update()
    },
    destroy() {
      abort.abort()
      clearInterval(clock)
      clearTimeout(timer)
      observer.disconnect()
      seq++
      worker.onmessage = worker.onerror = null
      worker.terminate()
      el('past').replaceChildren()
      el('paths').open = el('match-when').open = false
      el('memory').style.minHeight = ''
      el('memory').hidden = true
      result = null
      lines = []
    },
  }
}

// A local, optional model adapter. Render forecasts separately so the observed
// series, hit tests and analysis workers can never ingest generated prices.
export function scenarioPanel(chart, busy) {
  const canvas = el('projection'),
    group = new AbortController()
  const on = (node, type, fn, extra = {}) =>
    node.addEventListener(type, fn, { signal: group.signal, ...extra })
  const button = (id, fn) => on(el(id), 'click', fn)
  let active = false,
    replay = false,
    frozen = false,
    expanded = false
  let data = null,
    request = null,
    pendingCutoff = 0,
    inputKey = '',
    key = '',
    saved = null,
    idx = -1,
    stepIndex = 11,
    map = null,
    zoom = 1
  const cash = (v) => v.toFixed(2)
  const unit = ' ' + chart.viewport().symbol.split('/')[1]
  function duration(step) {
    const minutes = (step / 60000) * 12
    return minutes < 60 ? minutes + ' min' : minutes / 60 + (minutes === 60 ? ' hour' : ' hours')
  }
  const q = (a, p) => {
    const t = (a.length - 1) * p,
      i = Math.floor(t)
    return a[i] + (a[Math.ceil(t)] - a[i]) * (t - i)
  }
  function facts() {
    if (!data || !(frozen || replay)) return []
    const rows = [],
      { cutoff, step } = chart.analysisAnchor()
    for (let i = 0; i < 12; i++) {
      const t = data.cutoff + i * step,
        b = chart.inspect(t)
      if (t >= cutoff || !b || b.count !== b.slots) break
      rows.push(b)
    }
    return rows
  }
  function paint() {
    if (!active || !data || canvas.hidden) return
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = devicePixelRatio || 1
    if (w < 100 || h < 70) return
    const g = canvas.getContext('2d')
    const px = Math.round(w * dpr),
      py = Math.round(h * dpr)
    if (canvas.width !== px || canvas.height !== py) {
      canvas.width = px
      canvas.height = py
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)
    const { bars, paths, mid, lower, upper, origin, near, cutoff, step } = data
    const actual = facts(),
      n = Math.min(128, Math.max(6, Math.round(Math.min(40, w / 22) * zoom)))
    const past = bars.slice(-n),
      rows = past.concat(actual)
    const values = [...rows.flatMap((b) => [b.low, b.high]), ...(expanded ? paths.flat() : mid)]
    const lo = Math.min(...values),
      hi = Math.max(...values),
      pad = (hi - lo) * 0.12 || 0.01
    const width = w - 68,
      height = h - 28,
      dx = width / (n + 13)
    const x = (i) => dx * (n - 0.5 + i),
      y = (v) => (height * (hi + pad - v)) / (hi - lo + 2 * pad)
    const label = (text, a, b, ink = '#5e728b', align = 'left') => {
      g.fillStyle = ink
      g.textAlign = align
      g.fillText(text, a, b)
    }
    function line(a, b, c, d, col, lw = 1) {
      g.strokeStyle = col
      g.lineWidth = lw
      g.beginPath()
      g.moveTo(a, b)
      g.lineTo(c, d)
      g.stroke()
    }
    g.font = '11px ui-monospace, monospace'
    g.fillStyle = '#f7f4ff'
    g.fillRect(x(0.5), 0, width - x(0.5), height)
    const steps = Math.max(2, Math.floor(height / 58))
    for (let k = 0; k < steps; k++) {
      const v = lo + ((hi - lo) * k) / (steps - 1)
      line(0, y(v), width, y(v), '#e4eaf2')
      label(cash(v), width + 5, y(v) + 4)
    }
    const stride = Math.ceil(60 / dx)
    for (let j = 0; j < rows.length; j++) {
      const b = rows[j],
        u = x(j - n + 1),
        col = b.close >= b.open ? '#088875' : '#e4564d'
      line(u, y(b.high), u, y(b.low), col, 1.2)
      g.fillStyle = col
      g.fillRect(
        u - dx * 0.29,
        Math.min(y(b.open), y(b.close)),
        dx * 0.58,
        Math.max(1, Math.abs(y(b.open) - y(b.close))),
      )
    }
    for (let j = 0; j < n + 12; j += stride)
      label(
        clockTime(cutoff + (j - n) * step),
        Math.max(20, x(j - n + 1)),
        height + 17,
        undefined,
        'center',
      )
    const drawPath = (vs, col, lw) => {
      g.beginPath()
      g.moveTo(x(0), y(origin))
      vs.forEach((v, i) => g.lineTo(x(i + 1), y(v)))
      g.strokeStyle = col
      g.lineWidth = lw
      g.stroke()
    }
    if (expanded) {
      g.beginPath()
      g.moveTo(x(0), y(origin))
      upper.forEach((v, i) => g.lineTo(x(i + 1), y(v)))
      for (let i = 11; i >= 0; i--) g.lineTo(x(i + 1), y(lower[i]))
      g.fillStyle = '#9c7bd32d'
      g.fill()
      paths.forEach((a, i) =>
        drawPath(a, a[11] >= origin ? '#008b7a42' : '#dc5a5b42', 0.75 + near[i] * 0.09),
      )
      if (idx >= 0) drawPath(paths[idx], '#223757', 2.1)
    }
    g.setLineDash([4, 4])
    line(x(0.5), 0, x(0.5), height, '#7351ba')
    g.setLineDash([7, 4])
    drawPath(mid, purple, 2.6)
    g.setLineDash([])
    label(w < 340 ? 'Start' : 'Forecast starts', x(0.5) - 7, 16, purple, 'right')
    label(duration(data.step), width - 3, 16, purple, 'right')
    const v = idx < 0 ? mid[11] : paths[idx][stepIndex]
    const z = idx < 0 ? 12 : stepIndex + 1
    g.beginPath()
    g.arc(x(z), y(v), 4, 0, Math.PI * 2)
    g.fillStyle = purple
    g.fill()
    el('probe').textContent =
      idx < 0 ? '' : 'Path ' + (idx + 1) + ' · Candle ' + z + ' · ' + cash(v) + unit
    map = { x, y, dx }
    el('observed').hidden = !replay && !frozen
    if (replay || frozen) {
      const count = actual.length
      const mae = (a) =>
        cash(actual.reduce((sum, r, i) => sum + Math.abs(r.close - a(i)), 0) / count)
      el('actual-label').textContent = count === 12 ? 'Actual price' : 'Closed candles'
      el('actual-price').textContent =
        count === 12 ? cash(actual.at(-1).close) + unit : count + ' of 12'
      el('errors').textContent = count
        ? 'Kronos ' +
          mae((i) => mid[i]) +
          unit + ' · Baseline ' +
          mae(() => origin) +
          unit + ' over ' +
          count +
          (count === 1 ? ' candle.' : ' candles.')
        : ''
    } else el('errors').textContent = ''
  }
  function hover(e) {
    if (!expanded || !map || !data) return
    const box = canvas.getBoundingClientRect()
    const i = Math.round((e.clientX - box.left - map.x(0)) / map.dx) - 1
    let pick = -1,
      dist = 28
    if (i >= 0 && i < 12)
      data.paths.forEach((a, j) => {
        const d = Math.abs(map.y(a[i]) - (e.clientY - box.top))
        if (d < dist) {
          dist = d
          pick = j
        }
      })
    if (pick !== idx || i !== stepIndex) {
      stepIndex = i
      idx = pick
      paint()
    }
  }
  on(canvas, 'pointerdown', hover)
  on(canvas, 'pointermove', hover)
  on(canvas, 'pointerleave', () => {
    idx = -1
    paint()
  })
  function magnify(amount) {
    zoom = Math.max(0.35, Math.min(6, zoom * amount))
    paint()
  }
  on(
    canvas,
    'wheel',
    (e) => {
      e.preventDefault()
      magnify(e.deltaY < 0 ? 0.85 : 1.16)
    },
    { passive: false },
  )
  for (const id of ['in', 'out'])
    on(
      el(id),
      'click',
      (e) => {
        if (active && data) {
          e.stopImmediatePropagation()
          magnify(id === 'in' ? 0.7 : 1.4)
        }
      },
      { capture: true },
    )
  function message(text, fail = false) {
    el('run-state').removeAttribute('title')
    el('run-state').textContent = text
    el('retry').hidden = !fail
  }
  function clear() {
    busy()
    request?.abort()
    request = null
    inputKey = ''
    data = map = null
    idx = -1
    canvas.hidden = el('forecast-body').hidden = true
    canvas.width = canvas.height = 0
  }
  async function run(a) {
    const { step } = a
    let cutoff = a.cutoff - (replay ? 12 : 0) * step
    // A missing bar must never be invented. Replay can move to the most recent
    // complete historical window. Always display the cutoff that was actually used.
    if (replay && cutoff > 0) {
      let consecutive = 0
      for (let offset = 1; offset <= Math.min(3000, Math.floor(a.cutoff / step)); offset++) {
        const b = chart.inspect(a.cutoff - offset * step)
        consecutive = b && b.count === b.slots ? consecutive + 1 : 0
        if (consecutive === 140) {
          cutoff = a.cutoff - (offset - 128) * step
          break
        }
      }
    }
    const start = cutoff - 128 * step
    if (!a.cutoff || start < 0) {
      clear()
      message('Waiting for closed candles…')
      busy('Preparing Kronos…', 'Waiting for closed candles')
      return
    }
    const bars = []
    for (let i = 0; i < 128 + (replay ? 12 : 0); i++) {
      const b = chart.inspect(start + i * step)
      if (!b || b.count !== b.slots) {
        clear()
        message(
          'Need ' + (replay ? 140 : 128) + ' consecutive closed candles. Try another timeframe.',
          true,
        )
        return
      }
      if (i < 128) bars.push(b)
    }
    const body = JSON.stringify({
      start,
      step,
      bars: bars.map((b) => [b.open, b.high, b.low, b.close]),
    })
    // Revisions outside the context or an identical reconnect need no inference.
    if (inputKey === body && (data || request)) return
    clear()
    inputKey = body
    pendingCutoff = cutoff
    const current = (request = new AbortController())
    const timeout = setTimeout(() => current.abort(), 90000)
    current.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
    const horizon = (replay ? 'History test' : 'Next 12 candles') + ' · ' + step / 60000 + 'm'
    busy('Kronos is calculating…', horizon + ' · 24 scenarios')
    message('Calculating from 128 closed candles…')
    try {
      const r = await fetch('/forecast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: current.signal,
        body,
      })
      if (!r.ok) throw Error()
      const response = await r.json()
      if (request !== current) return
      const paths = response.paths
      if (
        response.model !== 'Kronos-base' ||
        response.cutoff !== cutoff ||
        response.step !== step ||
        paths.length !== 24 ||
        paths.some((v) => v.length !== 12 || v.some((z) => !Number.isFinite(z) || z <= 0))
      )
        throw Error()
      const quantile = (p) =>
        paths[0].map((_, i) =>
          q(
            paths.map((v) => v[i]).sort((a, b) => a - b),
            p,
          ),
        )
      const origin = bars.at(-1).close,
        mid = quantile(0.5),
        endings = paths.map((v) => v[11])
      const band = origin * 0.0005,
        near = endings.map((v) => endings.filter((w) => Math.abs(v - w) <= band).length)
      const up = endings.filter((v) => v > origin + band).length,
        down = endings.filter((v) => v < origin - band).length
      data = {
        step,
        bars,
        cutoff,
        paths,
        mid,
        lower: quantile(0.1),
        upper: quantile(0.9),
        near,
        origin,
      }
      el('horizon').textContent = 'Forecast in ' + duration(step)
      el('target').textContent = cash(mid[11]) + unit
      el('rise-count').textContent = up + ' up'
      el('same-count').textContent = 24 - up - down + ' flat'
      el('fall-count').textContent = down + ' down'
      el('forecast-body').hidden = canvas.hidden = false
      // Keep a slow forecast anchored to its original input when the feed advances.
      frozen = !replay && chart.analysisAnchor().cutoff > cutoff
      el('freeze').hidden = replay
      el('freeze').textContent = frozen ? 'Refresh forecast' : 'Track live prices'
      el('freeze').title = frozen
        ? 'Use the latest closed candles'
        : 'Keep this forecast and compare it as prices arrive'
      message(
        (replay && cutoff + 12 * step !== a.cutoff ? 'Earlier start' : 'Start') +
          ' · ' +
          shortDate(cutoff) +
          ' ' +
          clockTime(cutoff) +
          ' · ' +
          step / 60000 +
          'm candles',
      )
      el('run-state').title = fullTime(cutoff)
      paint()
    } catch {
      if (request === current)
        message(
          current.signal.aborted
            ? 'Kronos timed out. Please retry.'
            : 'Kronos is busy. Please retry in a few seconds.',
          true,
        )
    } finally {
      clearTimeout(timeout)
      // A later request owns the banner after a timeframe or replay switch.
      if (request === current) {
        request = null
        busy()
      }
    }
  }
  function refresh() {
    if (!active) return
    const a = chart.analysisAnchor()
    const token = [a.step, a.cutoff, a.version].join('/')
    if (key === token) return
    key = token
    if ((frozen || replay) && data && data.step === a.step) {
      paint()
      return
    }
    if (a.step !== lastStep) {
      frozen = false
      zoom = 1
    }
    if (request && a.step === lastStep) {
      if (replay || (a.cutoff > pendingCutoff && chart.viewport().follow)) return
    }
    lastStep = a.step
    run(a)
  }
  let lastStep
  function start(historical) {
    clear()
    replay = historical
    frozen = false
    key = ''
    el('now').setAttribute('aria-pressed', String(!replay))
    el('replay').setAttribute('aria-pressed', String(replay))
    chart.live()
    refresh()
  }
  button('now', () => start(false))
  button('replay', () => start(true))
  button('retry', () => start(replay))
  button('freeze', () => {
    if (frozen) return start(false)
    if (!data) return
    frozen = true
    el('freeze').textContent = 'Resume forecast'
    el('freeze').title = 'Calculate a new forecast from the latest candles'
    message('Tracking forecast from ' + shortDate(data.cutoff) + ' ' + clockTime(data.cutoff))
    el('run-state').title = fullTime(data.cutoff)
    paint()
  })
  button('expand-paths', () => {
    expanded = !expanded
    idx = -1
    el('expand-paths').setAttribute('aria-pressed', String(expanded))
    el('expand-paths').textContent = expanded ? 'Hide scenarios' : 'Show 24 scenarios'
    paint()
  })
  el('expand-paths').setAttribute('aria-pressed', 'false')
  el('expand-paths').textContent = 'Show 24 scenarios'
  const sizing = new ResizeObserver(paint)
  sizing.observe(canvas)
  function close() {
    active = false
    clear()
    if (saved && !saved.follow && saved.period === chart.viewport().period)
      chart.setWindow(saved.start, saved.end)
    saved = null
  }
  return {
    open(historical) {
      saved = chart.viewport()
      zoom = 1
      active = true
      start(historical)
    },
    close,
    refresh,
    destroy() {
      active = false
      clear()
      group.abort()
      sizing.disconnect()
    },
  }
}
