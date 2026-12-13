import { analogSearch } from '../src/analog.js'
import { shapeDistance } from '../src/series.js'

// Rank on the matching interval alone. Return timestamps and scores, never the source series.
export function findSketches({ pairs, step, cutoff }, query) {
  const rows = [],
    candidates = [],
    hits = [],
    n = query.length
  let streak = 0
  for (let j = 0; j < pairs.length && pairs[j] < cutoff; j += 2) {
    const time = pairs[j],
      close = pairs[j + 1]
    if (time - pairs[j - 2] !== step) streak = 0
    rows.push({ time, close })
    streak = Number.isFinite(close) ? streak + 1 : 0
    if (streak < n) continue
    const at = rows.length - n,
      score = 1 - shapeDistance(rows, at, query)
    if (score >= 0.75) candidates.push({ at, score })
  }
  candidates.sort((a, b) => b.score - a.score || b.at - a.at)
  const used = new Uint8Array(rows.length)
  for (const { at, score } of candidates) {
    if (used.subarray(at, at + n).includes(1)) continue
    used.fill(1, at, at + n)
    hits.push({ time: rows[at].time, score })
  }
  return hits
}
if (typeof self !== 'undefined')
  self.onmessage = ({ data: { id, snapshot, query } }) => {
    const result = query ? findSketches(snapshot, query) : analogSearch(snapshot)
    self.postMessage({ id, result })
  }
