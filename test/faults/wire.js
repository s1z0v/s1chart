// All prices and times are synthetic. This module has no imports from the chart.
export const symbol = 'LAB/USD',
  M = 60000,
  T = Date.UTC(2026, 11, 13, 9)
export const at = (i) => T + i * M
export function candle(i, close, revision = 0) {
  const p =
    100 +
    Math.round((Math.sin(i / 8) * 3 + Math.cos(i / 2.6) + Math.sin(i * 2.7) * 0.75) * 100) / 100
  const c = close ?? Math.round((p + Math.cos(2.3 * i) * 0.95) * 100) / 100
  return {
    time: at(i),
    open: p,
    close: c,
    high: Math.max(p, c) + 0.5,
    low: Math.min(p, c) - 0.5,
    revision,
  }
}
export const fixture = () => Array.from({ length: 100 }, (_, i) => candle(i))
export const frame = (bars) => ({ type: 'history', symbol, bars })
const event = (value) => ({ type: 'update', symbol, value })
const mark = (k) => event(candle(0, 100 + k / 100, k))
const tick = (sec, price, sequence = 0) => event({ time: at(100) + sec * 1000, price, sequence })
export const commands = {
  duplicates: () => [...Array.from({ length: 25 }, () => event(candle(100, 105, 1))), mark(1)],
  stale: () => [event(candle(99, 104, 9)), event(candle(99, 9, 3)), mark(1)],
  ticks: () => [tick(59, 101), tick(10, 98), tick(25, 108), tick(28, 93), tick(10, 98), mark(1)],
  ties: () => [tick(31, 105, 3), tick(31, 92, 1), tick(31, 99, 2), tick(31, 105, 3), mark(1)],
  gap: () => [event(candle(104, 103)), mark(1)],
  fill: () => [102, 100, 103, 101].map((i) => event(candle(i))).concat(mark(2)),
  revise: () => [event(candle(87, 111, 1)), mark(1)],
  repair: () => [event(candle(87, 101, 2)), mark(2)],
  burst: () =>
    Array.from({ length: 1000 }, (_, k) =>
      event(candle(99, k === 999 ? 105 : 99 + (k % 8), k + 1)),
    ).concat(mark(1)),
  badJson: () => ['{"value":'],
  badBar: () => [event({ ...candle(99, 110, 10), high: 1 })],
  badHistory: () => [frame([candle(95, 7), { ...candle(96), time: at(96) + 1 }])],
  conflict: () => [event(candle(99, 3, 0))],
  alien: () => [{ ...event(candle(99, 110, 4)), symbol: 'OTHER/USD' }],
  early: () => [event(candle(100, 77, 2))],
  replay: () => [
    frame([...fixture(), candle(100), candle(101), candle(102)]),
    event(candle(103, 104, 1)),
    event(candle(103, 104, 1)),
    mark(2),
  ],
  shuffled: () => [frame([...fixture().reverse(), candle(99, 110, 3), candle(99, 3, 1)]), mark(1)],
}
