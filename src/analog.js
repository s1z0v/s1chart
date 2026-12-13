import { shapeDistance } from './series.js'

const length = 32,
  horizon = 8,
  width = length + horizon
export const threshold = 0.8
function stats(paths) {
  const n = paths.length
  if (!n) return null
  const band = Array.from({ length: horizon + 1 }, (_, i) => {
    const sorted = paths.map((p) => p[i]).sort((a, b) => a - b)
    return [0.1, 0.5, 0.9].map((q) => {
      const k = q * (n - 1),
        j = Math.floor(k)
      return sorted[j] + (sorted[Math.ceil(k)] - sorted[j]) * (k - j)
    })
  })
  const up = paths.filter((p) => p[horizon] > 0).length
  const down = paths.filter((p) => p[horizon] < 0).length
  return { n, up, down, flat: n - up - down, median: band[horizon][1], band }
}

// Input comes from closedHistory. Missing constituent minutes are encoded as NaN.
// No data at or after cutoff is eligible, even with a longer snapshot.
export function analogSearch({ pairs, step, cutoff }) {
  const rows = []
  for (let j = 0; j < pairs.length && pairs[j] < cutoff; j += 2)
    rows.push({ time: pairs[j], close: pairs[j + 1] })
  const start = rows.length - length
  const empty = (reason) => ({ cutoff, matches: [], reason })
  if (start < width) return empty('Need at least 72 closed bars')
  const query = []
  for (let i = start; i < rows.length; i++) {
    const b = rows[i]
    if (b.time !== cutoff - (rows.length - i) * step || !Number.isFinite(b.close))
      return empty('Gap in the last 32 bars')
    query.push(b.close)
  }
  const min = Math.min(...query),
    span = Math.max(...query) - min
  if (!span) return empty('Flat window has no shape')
  const sketch = query.map((x) => (x - min) / span)
  const candidates = [],
    background = []
  function path(at) {
    const origin = rows[at + length - 1].close
    return Array.from(
      { length: horizon + 1 },
      (_, i) => (100 * (rows[at + length - 1 + i].close - origin)) / Math.abs(origin),
    )
  }
  let streak = 0,
    nextFree = 0
  for (let i = 0; i < start; i++) {
    if (i && rows[i].time !== rows[i - 1].time + step) streak = 0
    streak = Number.isFinite(rows[i].close) ? streak + 1 : 0
    if (streak < width) continue
    const at = i + 1 - width
    if (!rows[i - horizon].close) continue
    if (at >= nextFree) {
      background.push(path(at))
      nextFree = at + width
    }
    const score = 1 - shapeDistance(rows, at, sketch)
    if (score >= threshold) candidates.push({ at, score })
  }
  candidates.sort((a, b) => b.score - a.score || a.at - b.at)
  const busy = new Uint8Array(start),
    matches = []
  for (const { at, score } of candidates) {
    // Same-sized intervals overlap only when at least one endpoint is occupied.
    if (busy[at] || busy[at + width - 1]) continue
    busy.fill(1, at, at + width)
    const prices = rows.slice(at, at + width).map((b) => b.close)
    matches.push({
      time: rows[at].time,
      score,
      segment: prices.slice(0, length),
      next: prices.slice(length),
      path: path(at),
    })
    if (matches.length === 100) break
  }
  return {
    cutoff,
    query,
    matches,
    stats: stats(matches.map((m) => m.path)),
    baseline: stats(background),
    reason: matches.length ? '' : 'No complete matches at 80% similarity',
  }
}
