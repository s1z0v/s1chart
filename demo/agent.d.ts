import type { Chart } from '../index.js'
export interface RangeMs {
  from: number
  to: number
}
export interface AgentView {
  schema: 'market-chart/v1'
  capturedAt: string
  symbol: string
  scope: 'view' | 'selection'
  timeUnit: 'UTC Unix ms'
  periodMs: number
  range: RangeMs & { endExclusive: true }
  count: number
  gaps: RangeMs[]
  candles: Array<{
    time: number
    open: number
    high: number
    low: number
    close: number
    observed: number
    expected: number
    status: 'closed' | 'incomplete' | 'unconfirmed'
  }>
}
export function readView(chart: Chart, range?: RangeMs): AgentView
export function mountAgent(
  chart: Chart,
  plot: HTMLElement,
  controls: HTMLElement,
  options?: { viewInToolbar?: boolean },
): { readonly selecting: boolean; refresh(): void; destroy(): void }
