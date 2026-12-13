import { lower, series, levelEvents, matchShape, sampleSketch } from './src/series.js'
import { camera, invalidateBlocks } from './src/scale.js'
import { draw } from './src/render.js'
import { bind } from './src/input.js'
import { stream } from './src/socket.js'

const defaults = Object.freeze({
  predictiveNavigation: false,
  reuseHistory: true,
  blockCache: true,
})
function flags(current, patch) {
  const next = { ...current }
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(defaults, k) || typeof v !== 'boolean')
      throw TypeError('Invalid rendering option')
    next[k] = v
  }
  return next
}

export function createChart(
  host,
  {
    baseMs = 60000,
    capacity = 100000,
    digits = 2,
    onInspect,
    onStatus,
    onSelect,
    onDataChange,
    predictiveNavigation = false,
    reuseHistory = true,
    blockCache = true,
  } = {},
) {
  if (!Number.isInteger(digits) || digits < 0 || digits > 10) throw new RangeError('Invalid digits')
  let options = flags(defaults, { predictiveNavigation, reuseHistory, blockCache })
  const model = series(baseMs, capacity),
    cam = camera()
  const canvas = host.ownerDocument.createElement('canvas')
  const background = host.ownerDocument.createElement('canvas')
  const layer = {
    canvas: background,
    ctx: background.getContext('2d'),
    dirty: 'all',
    blocks: [],
    offset: 0,
    ...options,
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Canvas unavailable')
  canvas.style.cssText = 'display:block;touch-action:none;width:100%;height:100%;cursor:crosshair'
  canvas.tabIndex = 0
  canvas.setAttribute(
    'aria-label',
    'Price chart. Arrow keys to pan, plus and minus to zoom, End to resume.',
  )
  host.appendChild(canvas)
  let width = 0,
    height = 0,
    cursor = null,
    frame = null,
    disposed = false,
    symbol = '',
    version = 0,
    closedVersion = 0,
    stop = null,
    selected = null,
    selectionDirty = false
  const assertOpen = () => {
    if (disposed) throw Error('Chart destroyed')
  }
  let settleTimer = null
  function settle() {
    if (settleTimer !== null) {
      clearTimeout(settleTimer)
      settleTimer = null
    }
    if (layer.offset) {
      layer.offset = 0
      redraw()
    }
  }
  function setPerformance(patch) {
    assertOpen()
    const next = flags(options, patch)
    input.reset()
    if (next.blockCache !== options.blockCache) layer.blocks.length = 0
    options = next
    Object.assign(layer, options)
    redraw()
  }
  function paint() {
    frame = null
    if (disposed || !width || !height) return
    const dpr = host.ownerDocument.defaultView.devicePixelRatio || 1
    if (layer.dpr !== dpr) {
      layer.dpr = dpr
      layer.dirty = 'all'
    }
    const x = Math.round(width * dpr),
      y = Math.round(height * dpr)
    if (canvas.width !== x || canvas.height !== y) {
      canvas.width = x
      canvas.height = y
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (selectionDirty) {
      selectionDirty = false
      const detail = selected === null ? null : model.xray(selected)
      if (!detail) selected = null
      onSelect?.(detail)
      if (disposed) return
    }
    const offset = options.predictiveNavigation
      ? input.offset(host.ownerDocument.defaultView.performance.now())
      : 0
    if (layer.offset !== offset) layer.dirty = 'all'
    layer.offset = offset
    if (settleTimer !== null) {
      clearTimeout(settleTimer)
      settleTimer = null
    }
    if (offset) settleTimer = setTimeout(() => input.reset(), 24)
    const hit = draw(ctx, width, height, model, cam.read(), cursor, digits, selected, layer)
    onInspect?.(hit)
  }
  function redraw(change = 'all') {
    if (change === 'all' || !layer.dirty) layer.dirty = change
    if (frame === null && !disposed) frame = requestAnimationFrame(paint)
  }
  function select(time) {
    assertOpen()
    const next = time === null || model.period === baseMs ? null : (model.at(time)?.time ?? null)
    if (next === selected) return
    selected = next
    selectionDirty = true
    redraw()
  }
  function sync(reset) {
    input.reset()
    version++
    closedVersion++
    if (selected !== null) selectionDirty = true
    invalidateBlocks(layer.blocks, model.data)
    cam.sync(model.data, model.period, reset)
    redraw()
  }
  function size() {
    input.reset()
    width = canvas.clientWidth
    height = canvas.clientHeight
    redraw()
  }
  const observer = new ResizeObserver(size)
  observer.observe(canvas)
  function disconnect() {
    stop?.()
    stop = null
  }
  function push(event) {
    assertOpen()
    const before = cam.read(),
      oldFirst = model.data[0]?.time,
      oldLast = model.data.at(-1)?.time
    const oldest = model.oldestAtCapacity
    const result = model.push(event)
    const evicted = result === 'replace' ? undefined : oldest
    if (['append', 'replace', 'insert'].includes(result)) {
      version++
      const period = model.period
      const t = Math.floor(event.time / period) * period
      if (result === 'insert' || evicted !== undefined) invalidateBlocks(layer.blocks, model.data)
      else invalidateBlocks(layer.blocks, model.data, t)
      cam.sync(model.data, period, false)
      const after = cam.read()
      const visible = (x) => x < after.end && x + period > after.start
      const firstChanged = oldFirst !== model.data[0]?.time
      const last = model.data.at(-1)?.time
      const latestChanged = last !== oldLast
      if (latestChanged || t < last || evicted !== undefined) closedVersion++
      const detailChanged =
        selected !== null &&
        (selected === t || (firstChanged && selected === oldFirst) || selected === evicted)
      if (detailChanged) selectionDirty = true
      const shifted = before.start !== after.start || before.end !== after.end
      if (
        !shifted &&
        !visible(t) &&
        !visible(evicted) &&
        !(latestChanged && visible(oldLast)) &&
        !(firstChanged && visible(oldFirst))
      ) {
        if (result !== 'replace') layer.dirty = 'all'
        if (detailChanged) redraw(null)
        else onDataChange?.(version)
      } else redraw(result === 'replace' && t === last && !shifted ? 'tail' : 'all')
    }
    return result
  }
  function analysisAnchor() {
    assertOpen()
    const step = model.period
    const cutoff = Math.min(model.data.at(-1)?.time ?? 0, Math.floor(cam.read().end / step) * step)
    return { step, cutoff, version: closedVersion, symbol }
  }
  const actions = {
    live() {
      assertOpen()
      cursor = null
      input.reset()
      cam.live()
      redraw()
    },
    zoom(factor, anchor = 0.5) {
      assertOpen()
      input.reset()
      cam.zoom(factor, anchor)
      redraw()
    },
    pan(fraction) {
      assertOpen()
      input.reset()
      cam.pan(fraction)
      redraw()
    },
  }
  const input = bind(canvas, {
    predictive: () => options.predictiveNavigation,
    settle,
    drag(fraction) {
      const a = cam.read()
      cam.pan(fraction)
      const b = cam.read()
      redraw()
      return (
        options.predictiveNavigation &&
        !b.follow &&
        Math.abs((b.start - a.start) / (a.end - a.start) - fraction) < 1e-6
      )
    },
    ...actions,
    tap: onSelect
      ? (point) => {
          if (!point) {
            select(null)
            return
          }
          if (point.x < 0 || point.x >= width - 72 || point.y < 0 || point.y >= height - 31) return
          const { start, end } = cam.read()
          const t = start + (point.x * (end - start)) / (width - 72)
          const bar = model.at(t)
          select(bar?.time === selected ? null : (bar?.time ?? null))
        }
      : null,
    inspect(point) {
      cursor = point
      redraw(null)
    },
  })
  size()
  return {
    ...actions,
    select,
    performanceOptions() {
      assertOpen()
      return { ...options }
    },
    setPerformance,
    resetPerformance() {
      setPerformance(defaults)
    },
    cancelGesture() {
      assertOpen()
      input.cancel()
      cursor = null
      redraw(null)
    },
    coordinates() {
      assertOpen()
      const p = layer.projection
      if (!p) return null
      const { width, height, x, y, price, time } = p
      return { width, height, x, y, price, time, version, offsetPx: layer.offset }
    },
    setWindow(start, end, follow = false) {
      assertOpen()
      input.reset()
      cam.frame(start, end, follow)
      cursor = null
      redraw()
    },
    analysisAnchor,
    closedHistory() {
      const anchor = analysisAnchor()
      const rows = model.data
      const n = lower(rows, anchor.cutoff)
      const pairs = new Float64Array(n * 2)
      for (let i = 0; i < n; i++) {
        pairs[i * 2] = rows[i].time
        pairs[i * 2 + 1] = (rows[i].count ?? 1) === anchor.step / baseMs ? rows[i].close : NaN
      }
      return { ...anchor, pairs }
    },
    levelStory(level, tolerance) {
      assertOpen()
      const { start, end } = cam.read()
      return levelEvents(model.data, model.period, baseMs, level, tolerance, start, end)
    },
    search(points, length) {
      assertOpen()
      const sketch = sampleSketch(points, length)
      return { sketch, matches: matchShape(model.data, model.period, baseMs, sketch) }
    },
    xray(time) {
      assertOpen()
      return model.xray(time)
    },
    push,
    disconnect,
    setSeries(name, bars = [], options) {
      assertOpen()
      if (typeof name !== 'string' || !name.trim()) throw Error('Symbol required')
      model.history(bars, options)
      disconnect()
      select(null)
      symbol = name
      cursor = null
      sync(true)
    },
    setHistory(bars, options) {
      assertOpen()
      model.history(bars, options)
      sync(false)
    },
    setTimeframe(ms) {
      assertOpen()
      const previous = model.period
      model.timeframe(ms)
      if (previous !== ms) select(null)
      cursor = null
      sync(false)
    },
    inspect(time) {
      assertOpen()
      return model.at(time)
    },
    viewport() {
      assertOpen()
      return { ...cam.read(), symbol, period: model.period }
    },
    resize(w, h) {
      assertOpen()
      if (w !== undefined && (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1))
        throw RangeError('Invalid size')
      canvas.style.width = w === undefined ? '100%' : w + 'px'
      canvas.style.height = w === undefined ? '100%' : h + 'px'
      size()
    },
    connect(url) {
      assertOpen()
      disconnect()
      const session = stream(
        url,
        (msg) => {
          if (msg.symbol !== symbol) throw Error('Unexpected series')
          if (msg.type === 'history') {
            model.history(msg.bars)
            sync(false)
          } else if (msg.type === 'update') {
            if (push(msg.value) === 'conflict') throw Error('Conflicting bar')
          } else throw Error('Unknown frame')
        },
        (status) => onStatus?.(status),
      )
      stop = session.close
      try {
        session.open()
      } catch (error) {
        if (stop === session.close) disconnect()
        throw error
      }
    },
    destroy() {
      if (disposed) return
      disposed = true
      disconnect()
      observer.disconnect()
      input.release()
      if (frame !== null) cancelAnimationFrame(frame)
      canvas.remove()
      background.width = background.height = 0
      layer.projection = null
      layer.blocks.length = 0
      model.history([])
      cursor = null
      onDataChange = onSelect = onInspect = onStatus = null
    },
  }
}
