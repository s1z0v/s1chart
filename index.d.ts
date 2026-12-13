export interface HistoryOptions {
  /** Applied only to the imported snapshot. Live events always use milliseconds. */
  timeUnit?: 'ms' | 's'
}
export interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
  revision?: number
}
export interface Tick {
  time: number
  price: number
  sequence?: number
}
export interface Inspection extends Bar {
  count: number
  slots: number
}
export interface CandleDetail {
  parent: Inspection
  baseMs: number
  bars: Bar[]
  highTime: number
  lowTime: number
  order: 'high-first' | 'low-first' | 'incomplete' | 'same-bucket'
}
export type Hit = { time: number; bar: Inspection | null } | null
export type Status = 'connecting' | 'streaming' | 'invalid' | 'reconnecting'
export interface PerformanceOptions {
  predictiveNavigation: boolean
  reuseHistory: boolean
  blockCache: boolean
}
export interface Options extends Partial<PerformanceOptions> {
  baseMs?: number
  capacity?: number
  digits?: number
  onSelect?: (detail: CandleDetail | null) => void
  onDataChange?: (version: number) => void
  onInspect?: (hit: Hit) => void
  onStatus?: (status: Status) => void
}
export interface Reaction {
  kind: 'bounce' | 'up' | 'down' | 'false' | 'retest'
  time: number
  confirmed: number
  close: number
}
export interface ShapeMatch {
  time: number
  score: number
  segment: number[]
  next: number[]
}
export interface Plot {
  width: number
  height: number
  version: number
  offsetPx: number
  x(time: number): number
  y(price: number): number
  time(x: number): number
  price(y: number): number
}
export interface Chart {
  performanceOptions(): PerformanceOptions
  setPerformance(patch: Partial<PerformanceOptions>): void
  resetPerformance(): void
  cancelGesture(): void
  coordinates(): Plot | null
  setWindow(start: number, end: number, follow?: boolean): void
  levelStory(level: number, tolerance: number): Reaction[]
  analysisAnchor(): { step: number; cutoff: number; version: number; symbol: string }
  closedHistory(): {
    step: number
    cutoff: number
    version: number
    symbol: string
    pairs: Float64Array
  }
  search(
    points: readonly { x: number; y: number }[],
    length: number,
  ): { sketch: number[]; matches: ShapeMatch[] }

  setSeries(name: string, history?: readonly Bar[], options?: HistoryOptions): void
  setHistory(history: readonly Bar[], options?: HistoryOptions): void
  setTimeframe(ms: number): void
  push(
    event: Bar | Tick,
  ): 'append' | 'replace' | 'insert' | 'expired' | 'stale' | 'snapshot' | 'unchanged' | 'conflict'
  connect(url: string): void
  disconnect(): void
  viewport(): { start: number; end: number; follow: boolean; symbol: string; period: number }
  xray(time: number): CandleDetail | null
  select(time: number | null): void
  inspect(time: number): Inspection | null
  resize(): void
  resize(width: number, height: number): void
  live(): void
  zoom(factor: number, anchor?: number): void
  pan(fraction: number): void
  destroy(): void
}
export function createChart(host: HTMLElement, options?: Options): Chart
