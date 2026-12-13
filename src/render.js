import { lower } from './series.js'
import { glyphs, project } from './scale.js'
const up = '#048670',
  down = '#df584c',
  label = '#52637a'
function line(c, x, y, x2, y2, color) {
  c.strokeStyle = color
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(x2, y2)
  c.stroke()
}
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function shortDate(t) {
  const d = new Date(t)
  return months[d.getUTCMonth()] + ' ' + d.getUTCDate()
}
export const clockTime = (t, seconds = false) =>
  new Date(t).toISOString().slice(11, seconds ? 19 : 16)
export const fullTime = (t) =>
  shortDate(t) + ', ' + new Date(t).getUTCFullYear() + ' · ' + clockTime(t) + ' UTC'
const textTime = (t, tick) =>
  tick >= 86400000 || (tick >= 60000 && t % 86400000 === 0)
    ? shortDate(t)
    : clockTime(t, tick < 60000)
function nice(n) {
  const unit = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 2.5, 5, 10].find((x) => x * unit >= n) * unit
}
function chip(c, x, y, w, text, color) {
  c.fillStyle = '#fff'
  if (w === 71) c.fillRect(x, y - 17, w, 34)
  else c.fillRect(x - 32, y - 13, w + 64, 26)
  c.fillStyle = color
  c.fillRect(x, y - 10, w, 20)
  c.fillStyle = '#fff'
  c.textAlign = 'center'
  c.fillText(text, x + w / 2, y)
}
function candle(c, p, center, r) {
  const bw = Math.max(1, Math.min(32, Math.floor(p.slot * 0.72)))
  const x = Math.floor(center),
    y1 = p.y(r.open),
    y2 = p.y(r.close)
  c.fillStyle = r.close >= r.open ? up : down
  c.fillRect(x, p.y(r.high), 1, Math.max(1, p.y(r.low) - p.y(r.high)))
  c.fillRect(x - Math.floor(bw / 2), Math.min(y1, y2), bw, Math.max(1, Math.abs(y1 - y2)))
}
function history(c, width, height, rows, step, view, digits, selected, p, split, axes) {
  const { width: w, height: h } = p
  c.fillStyle = 'white'
  c.fillRect(0, 0, width, height)
  c.font = '11px ui-monospace, monospace'
  c.textBaseline = 'middle'
  c.textAlign = 'left'
  const inc = nice((p.max - p.min) / Math.max(2, h / 55))
  const precision = Math.min(12, Math.max(digits, 1 - Math.floor(Math.log10(inc))))
  for (let i = 0; i < 30; i++) {
    const price = (Math.ceil(p.min / inc) + i) * inc
    if (price > p.max) break
    const y = Math.round(p.y(price)) + 0.5
    if (y < 10 || y > h - 8) continue
    line(c, 0, y, w, y, '#eaf0f4')
    c.fillStyle = label
    if (axes) axes.prices.push([price.toFixed(precision), y])
    else c.fillText(price.toFixed(precision), w + 7, y, 63)
  }
  const span = view.end - view.start
  const tick =
    [
      1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 900000, 1800000,
      3600000, 7200000, 14400000, 21600000, 43200000, 86400000, 604800000,
    ].find((v) => v >= (span * (span > 86400000 ? 104 : 88)) / w) || nice((span * 100) / w)
  c.textAlign = 'center'
  for (let t = Math.ceil(view.start / tick) * tick; t < view.end; t += tick) {
    const x = Math.round(p.x(t)) + 0.5
    if (x < 35 || x > w - 30) continue
    line(c, x, 0, x, h, '#eff3f7')
    c.fillStyle = label
    if (axes) axes.times.push([textTime(t, tick), x])
    else c.fillText(textTime(t, tick), x, h + 15)
  }
  c.fillStyle = label
  if (!rows.length) {
    c.fillText('Waiting for history', w / 2, h / 2)
    return null
  }
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  if (selected !== null) {
    const x = p.x(selected)
    c.fillStyle = '#e7efff'
    c.fillRect(x, 0, p.slot, h)
    c.fillStyle = '#2965da'
    c.fillRect(x, h - 3, p.slot, 3)
  }
  const visible = split || p.shift ? { ...p, right: p.right - Number(split) } : p
  // Include only the extra edge revealed by horizontal motion. Keep the real scale.
  if (p.shift > 0) visible.left = lower(rows, p.time(-p.shift) - step)
  if (p.shift < 0 && !split) visible.right = lower(rows, p.time(w - p.shift))
  glyphs(rows, step, visible, (center, r) => candle(c, p, center, r))
  c.restore()
}
export function draw(c, width, height, model, view, cursor, digits, selected = null, layer = null) {
  const fmt = (n) => n.toFixed(digits),
    rows = model.data,
    step = model.period
  const w = Math.max(1, width - 72),
    h = Math.max(1, height - 31)
  // Use the cached projection for a cursor move. A tail revision must recheck extrema.
  const old = layer?.projection
  if (layer?.reuseHistory === false) layer.dirty = 'all'
  const exact =
    old && !layer.dirty
      ? old
      : project(rows, step, view, w, h, layer?.blockCache === false ? undefined : layer?.blocks)
  const offset = layer?.offset || 0
  // Preserve the domain, y scale, hit testing and analytical state.
  const p = offset ? { ...exact, shift: offset, x: (t) => exact.x(t) + offset } : exact
  const split = !!layer && p.slot >= 2 && p.right === rows.length && p.left < p.right
  if (layer) {
    const background = layer.canvas
    const sameScale =
      old && old.min === p.min && old.max === p.max && old.left === p.left && old.right === p.right
    if (!old || layer.dirty === 'all' || !sameScale || (layer.dirty === 'tail' && !split)) {
      const ctx = layer.ctx
      if (background.width !== c.canvas.width || background.height !== c.canvas.height) {
        background.width = c.canvas.width
        background.height = c.canvas.height
      }
      ctx.setTransform(c.getTransform())
      layer.axes = { prices: [], times: [] }
      history(ctx, width, height, rows, step, view, digits, selected, p, split, layer.axes)
    }
    layer.projection = exact
    layer.dirty = null
    c.save()
    c.resetTransform()
    c.drawImage(background, 0, 0)
    c.restore()
    if (split) {
      c.save()
      c.beginPath()
      c.rect(0, 0, w, h)
      c.clip()
      const tail = rows.at(-1)
      candle(c, p, p.x(tail.time + step / 2), tail)
      c.restore()
    }
  } else history(c, width, height, rows, step, view, digits, selected, p, false)
  if (!rows.length) return null
  c.font = '11px ui-monospace, monospace'
  c.textBaseline = 'middle'
  const last = rows.at(-1),
    y = p.y(last.close)
  const showLast = p.right === rows.length && p.left < p.right
  if (layer) {
    const hover = cursor && cursor.x >= 0 && cursor.x < w && cursor.y >= 0 && cursor.y <= h
    c.fillStyle = label
    c.textAlign = 'left'
    for (const [value, at] of layer.axes.prices) {
      if ((showLast && Math.abs(y - at) < 24) || (hover && Math.abs(cursor.y - at) < 24)) continue
      c.fillText(value, w + 7, at, 63)
    }
    c.textAlign = 'center'
    for (const [value, x] of layer.axes.times) {
      if (hover && Math.abs(Math.max(53, Math.min(cursor.x, w - 53)) - x) < 130) continue
      c.fillText(value, x, h + 15)
    }
  }
  if (showLast && (!cursor || cursor.x >= w || cursor.x < 0 || Math.abs(cursor.y - y) > 24)) {
    const color = last.close >= last.open ? up : down
    c.setLineDash([3, 4])
    line(c, 0, y, w, y, color)
    c.setLineDash([])
    chip(c, w, y, 71, fmt(last.close), color)
  }
  if (!cursor || cursor.x < 0 || cursor.x >= w || cursor.y < 0 || cursor.y > h) return null
  const t = Math.floor(p.time(cursor.x) / step) * step,
    b = model.at(t)
  const at = Math.min(w, Math.max(0, p.x(t + step / 2)))
  c.setLineDash([3, 3])
  line(c, at, 0, at, h, label)
  line(c, 0, cursor.y, w, cursor.y, label)
  c.setLineDash([])
  chip(c, w, Math.max(10, Math.min(h - 10, cursor.y)), 71, fmt(p.price(cursor.y)), '#1b3045')
  chip(
    c,
    Math.max(0, Math.min(at - 53, w - 106)),
    h + 14,
    106,
    shortDate(t) + ' ' + clockTime(t, step < 60000),
    '#1b3045',
  )
  const text = b
    ? ['O ' + fmt(b.open), 'H ' + fmt(b.high), 'L ' + fmt(b.low), 'C ' + fmt(b.close)]
    : ['No data']
  const box = 116,
    tx = at > w / 2 ? 9 : w - box - 9
  c.fillStyle = '#182c43ef'
  c.fillRect(tx, 10, box, 14 + text.length * 18)
  c.fillStyle = 'white'
  c.textAlign = 'left'
  text.forEach((v, i) => c.fillText(v, tx + 10, 26 + i * 18, 98))
  return { time: t, bar: b }
}
