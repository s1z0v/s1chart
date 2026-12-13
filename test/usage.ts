import { readView, type AgentView } from '../demo/agent.js'
import { createChart, type Bar, type Hit, type Status } from '../index.js'
const history: Bar[] = [{ time: 0, open: 10, high: 12, low: 8, close: 11 }]
const chart = createChart(document.body, {
  onInspect: (hit: Hit) => hit?.bar?.open,
  onStatus: (status: Status) => console.log(status),
  onDataChange: (version: number) => console.log(version),
})
chart.setSeries('TEST', history, { timeUnit: 's' })
chart.setHistory(history, { timeUnit: 'ms' })
chart.setHistory(history, { timeUnit: 's' })
// @ts-expect-error No inference or arbitrary time unit strings.
chart.setHistory(history, { timeUnit: 'auto' })
chart.setSeries('TEST', history)
chart.push({ price: 9, time: 61200 })
chart.setTimeframe(300000)
chart.select(0)
chart.xray(0)?.bars.map((b) => b.open)
chart.select(null)
chart.resize(600, 300)
chart.coordinates()?.price(120)
chart.levelStory(10, 0.01).map((x) => x.kind)
chart
  .search(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    6,
  )
  .matches.map((m) => m.next)
chart.setWindow(0, 3000000)
chart.setPerformance({ predictiveNavigation: true })
chart.performanceOptions().blockCache
chart.resetPerformance()
chart.cancelGesture()
const snapshot: AgentView = readView(chart)
snapshot.candles.map((c) => c.status)
chart.connect('ws://127.0.0.1:8792/stream')
chart.disconnect()
chart.destroy()

import { createChart as compact } from '../dist/s1-chart.min.js'
const embedded = compact(document.body)
embedded.setHistory(history, { timeUnit: 's' })
embedded.destroy()
