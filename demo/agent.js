// Optional consumer of the public chart contract. No transport, workers or storage.
export function readView(chart, range) {
  const { start, end, period, symbol } = chart.viewport()
  const first = Math.max(0, Math.floor(start / period) * period)
  const last = Math.ceil(end / period) * period
  const { from, to } = range === undefined ? { from: first, to: last } : range
  if (
    ![from, to].every(Number.isSafeInteger) ||
    from < first ||
    to > last ||
    from >= to ||
    from % period ||
    to % period
  )
    throw RangeError('Select whole candles within the view.')
  if ((to - from) / period > 5000) throw RangeError('Choose a range of up to 5,000 intervals.')
  const cutoff = chart.analysisAnchor().cutoff
  const candles = [],
    gaps = []
  let gapStart = null
  for (let time = from; time < to; time += period) {
    const b = chart.inspect(time)
    if (!b) {
      if (candles.length && gapStart === null) gapStart = time
      continue
    }
    // The camera includes padding. Only holes between observations count as gaps.
    if (gapStart !== null) {
      gaps.push({ from: gapStart, to: time })
      gapStart = null
    }
    const { open, high, low, close, count, slots } = b
    candles.push({
      time,
      open,
      high,
      low,
      close,
      observed: count,
      expected: slots,
      status: time >= cutoff ? 'unconfirmed' : count < slots ? 'incomplete' : 'closed',
    })
  }
  return {
    schema: 'market-chart/v1',
    capturedAt: new Date().toISOString(),
    symbol,
    scope: range === undefined ? 'view' : 'selection',
    timeUnit: 'UTC Unix ms',
    periodMs: period,
    range: { from, to, endExclusive: true },
    count: candles.length,
    gaps,
    candles,
  }
}

// Mount only while the tool is open. plot is the positioned parent of the canvas.
export function mountAgent(chart, plot, controls, { viewInToolbar = false } = {}) {
  const doc = controls.ownerDocument,
    win = doc.defaultView
  const life = new win.AbortController()
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: life.signal })
  const make = (tag, text) => {
    const el = doc.createElement(tag)
    el.textContent = text
    return el
  }
  const root = make('div', '')
  root.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px'
  const status = make('span', '')
  status.setAttribute('role', 'status')
  status.style.cssText = 'flex-basis:100%;font-size:13px;line-height:1.45'
  const button = (title, action) => {
    const b = make('button', title)
    b.type = 'button'
    root.append(b)
    on(b, 'click', action)
    return b
  }
  const copy = button('Copy view', () => write(false))
  const save = button('Save JSON', () => write(true))
  const select = button('Select range', begin)
  const reset = button('Clear', clear)
  root.append(status)
  controls.append(root)
  const shield = make('div', ''),
    band = make('div', '')
  shield.style.cssText =
    'position:absolute;left:0;top:0;z-index:9;touch-action:none;cursor:crosshair;user-select:none;background:#5142dc06'
  band.style.cssText =
    'position:absolute;top:0;bottom:0;pointer-events:none;background:#5944ec21;border-inline:2px solid #6550d5;box-sizing:border-box'
  const highlight = make('span', '')
  highlight.setAttribute('aria-hidden', 'true')
  highlight.style.cssText = band.style.cssText + ';z-index:2;bottom:auto'
  function refresh() {
    if (!frozen) return
    const { start, end, symbol, period } = chart.viewport()
    if (symbol !== frozen.symbol || period !== frozen.periodMs) return clear()
    const frame = chart.coordinates()
    if (!frame) {
      highlight.hidden = true
      return
    }
    const edge = (t) =>
      Math.max(
        0,
        Math.min(frame.width, ((t - start) * frame.width) / (end - start) + (frame.offsetPx || 0)),
      )
    const a = edge(frozen.range.from),
      b = edge(frozen.range.to)
    highlight.hidden = b <= a
    highlight.style.left = a + 'px'
    highlight.style.width = b - a + 'px'
    highlight.style.height = frame.height + 'px'
  }
  shield.append(band)
  let drag = null,
    frozen = null,
    epoch = 0
  const urls = new Map()
  function clear() {
    epoch++
    drag = frozen = null
    shield.remove()
    highlight.remove()
    band.hidden = reset.hidden = true
    select.textContent = 'Select range'
    copy.hidden = viewInToolbar
    copy.textContent = 'Copy view'
    copy.disabled = save.disabled = false
    status.textContent = 'Visible candles · Local only'
  }
  function begin() {
    if (shield.isConnected) return clear()
    clear()
    chart.cancelGesture()
    const p = chart.coordinates()
    if (!p) return
    shield.style.width = p.width + 'px'
    shield.style.height = p.height + 'px'
    plot.append(shield)
    select.textContent = 'Cancel'
    copy.disabled = save.disabled = true
    status.textContent = 'Drag across candles or tap one.'
  }
  const slot = (e) => {
    const r = shield.getBoundingClientRect()
    const x = Math.min(r.width - 0.0001, Math.max(0, e.clientX - r.left))
    const { start, end, period } = drag.view
    return Math.max(0, Math.floor((start + ((end - start) * x) / r.width) / period) * period)
  }
  function mark(e) {
    const t = slot(e),
      { start, end, period } = drag.view
    const from = Math.min(drag.first, t),
      to = Math.max(drag.first, t) + period
    const percent = (at) => Math.max(0, Math.min(100, ((at - start) * 100) / (end - start)))
    band.hidden = false
    band.style.left = percent(from) + '%'
    band.style.width = percent(to) - percent(from) + '%'
    status.textContent = (to - from) / period + ' intervals selected'
    return { from, to }
  }
  on(shield, 'pointerdown', (e) => {
    if (drag || !e.isPrimary) return clear()
    if (e.button !== 0) return
    shield.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, view: chart.viewport() }
    drag.first = slot(e)
    mark(e)
  })
  on(shield, 'pointermove', (e) => {
    if (drag?.id === e.pointerId) mark(e)
  })
  function describe(data) {
    const a = new Date(data.range.from),
      b = new Date(data.range.to)
    const clock = (t) => t.toISOString().slice(11, 16)
    const day = (t) =>
      t.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
    const next = a.toISOString().slice(0, 10) !== b.toISOString().slice(0, 10)
    return (
      data.count +
      (data.count === 1 ? ' candle' : ' candles') +
      ' · ' +
      day(a) +
      ' ' +
      clock(a) +
      ' to ' +
      (next ? day(b) + ' ' : '') +
      clock(b)
    )
  }
  on(shield, 'pointerup', (e) => {
    if (drag?.id !== e.pointerId) return
    const range = mark(e),
      original = drag.view,
      now = chart.viewport()
    clear()
    if (['symbol', 'period', 'start', 'end'].some((k) => original[k] !== now[k])) {
      status.textContent = 'Chart moved. Select the range again.'
      return
    }
    try {
      const data = readView(chart, range)
      if (!data.count) throw Error('No observations in that range.')
      frozen = data
      plot.append(highlight)
      refresh()
      copy.hidden = false
      copy.textContent = 'Copy selection'
      reset.hidden = false
      status.textContent = 'Frozen · ' + data.symbol + ' · ' + describe(data)
    } catch (err) {
      status.textContent = err.message
    }
  })
  for (const event of ['pointercancel', 'lostpointercapture'])
    on(shield, event, (e) => {
      if (drag?.id === e.pointerId) clear()
    })
  on(doc, 'keydown', (e) => {
    if (e.key === 'Escape' && (frozen || shield.isConnected)) clear()
  })
  on(win, 'resize', () => {
    if (shield.isConnected) clear()
  })
  on(win, 'blur', () => {
    if (shield.isConnected) clear()
  })
  function release(url) {
    win.clearTimeout(urls.get(url))
    win.URL.revokeObjectURL(url)
    urls.delete(url)
  }
  async function write(download) {
    const ticket = ++epoch
    try {
      const data = frozen || readView(chart)
      if (!data.count) throw Error('No observations to export.')
      const json = JSON.stringify(data, null, 2)
      if (download) {
        const a = make('a', '')
        const url = win.URL.createObjectURL(new win.Blob([json], { type: 'application/json' }))
        urls.set(
          url,
          win.setTimeout(() => release(url), 1000),
        )
        a.href = url
        a.download = 's1-chart-' + data.range.from + '.json'
        a.click()
      } else {
        try {
          await win.navigator.clipboard.writeText(json)
        } catch {
          throw Error('Clipboard unavailable. Use Save JSON.')
        }
      }
      if (ticket === epoch)
        status.textContent =
          (download ? 'Download requested' : 'Copied') +
          ' · ' +
          data.symbol +
          ' · ' +
          describe(data)
    } catch (err) {
      if (ticket === epoch) status.textContent = err.message
    }
  }
  clear()
  return {
    refresh,
    get selecting() {
      return !!frozen || shield.isConnected
    },
    destroy() {
      life.abort()
      clear()
      for (const url of urls.keys()) release(url)
      root.remove()
    },
  }
}
