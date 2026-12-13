import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const server = createServer(async (req, res) => {
  if (req.url === '/')
    return res.end('<!doctype html><div id="root" style="width:720px;height:380px"></div>')
  if (!/^\/(index|src\/[a-z]+)\.js$/.test(req.url)) return res.writeHead(404).end()
  res.setHeader('Content-Type', 'text/javascript')
  res.end(await readFile(new URL('..' + req.url, import.meta.url)))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
try {
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    const browser = await pw[engine].launch()
    try {
      const p = await browser.newPage({ deviceScaleFactor: 2, hasTouch: true })
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto('http://127.0.0.1:' + server.address().port)
      const results = await p.evaluate(async () => {
        const { createChart } = await import('/index.js')
        const { projectedDrag } = await import('/src/input.js')
        const check = (v, msg) => {
          if (!v) throw Error(msg)
        }
        const input = [1, 2, 3].map((x, i) => ({ x: x * 8, t: i * 5, y: 100 }))
        check(projectedDrag(input, 19) === 8, 'limit')
        check(projectedDrag(input, 40) === 0, 'expired')
        check(projectedDrag([...input.slice(0, 2), { x: 14, t: 10, y: 100 }], 11) === 0, 'reversal')
        const frame = () => new Promise((ok) => requestAnimationFrame(ok))
        const pause = (ms) => new Promise((ok) => setTimeout(ok, ms))
        const host = document.getElementById('root'),
          M = 60000
        let selected = null,
          layers = 0,
          paints = 0
        const original = CanvasRenderingContext2D.prototype.fillRect
        CanvasRenderingContext2D.prototype.fillRect = function (...args) {
          if (!this.canvas.isConnected && args[0] === 0 && args[1] === 0 && args[2] > 300) layers++
          return original.apply(this, args)
        }
        const chart = createChart(host, {
          onSelect: (s) => (selected = s),
          onInspect() {
            paints++
          },
        })
        const c = host.firstChild
        c.setPointerCapture = () => {}
        const emit = (type, x, id = 1, coalesced = false) => {
          const e = new PointerEvent(type, {
            pointerId: id,
            clientX: x,
            clientY: 106,
            pointerType: 'touch',
            button: 0,
          })
          if (coalesced) {
            const t = performance.now() - 1
            Object.defineProperty(e, 'getCoalescedEvents', {
              value: () =>
                [2, 1, 0].map((i) => ({ clientX: x - 4 * i, clientY: 106, timeStamp: t - 5 * i })),
            })
          }
          c.dispatchEvent(e)
        }
        const offset = () => chart.coordinates().offsetPx
        const exact = () => JSON.stringify(chart.viewport())
        const bar = (i) => ({
          time: i * M,
          open: 10,
          high: 15,
          low: 5,
          close: 10 + Math.cos(i * 0.2),
        })
        const rows = Array.from({ length: 90000 }, (_, i) => bar(i)).filter(
          (b) => b.time !== 82400 * M,
        )
        chart.setSeries('S', rows)
        await frame()
        await frame()
        const profile = () => Object.values(chart.performanceOptions()).map(Number).join('')
        check(profile() === '011', 'defaults')
        let rejected = false
        try {
          chart.setPerformance({ blockCache: 1 })
        } catch {
          rejected = true
        }
        check(rejected && profile() === '011', 'atomic validation')
        let ref = null,
          rollback,
          expectedView
        const matrix = []
        for (const n of [0, 4, 2, 1, 6, 5, 3, 7]) {
          const code = n.toString(2).padStart(3, '0')
          const flags = {
            predictiveNavigation: !!(n & 4),
            reuseHistory: !!(n & 2),
            blockCache: !!(n & 1),
          }
          chart.setTimeframe(M)
          chart.setWindow(1200 * M, 86500 * M)
          chart.cancelGesture()
          const v = exact()
          chart.setPerformance(flags)
          await frame()
          check(profile() === code && exact() === v, 'switch changed camera ' + code)
          check(!chart.inspect(82400 * M), 'gap')
          const pixels = c.toDataURL()
          ref ??= pixels
          check(ref === pixels, 'dense frame ' + code)
          const init = layers
          c.dispatchEvent(
            new PointerEvent('pointermove', { clientX: 286, clientY: 150, pointerType: 'mouse' }),
          )
          await frame()
          const layerDelta = layers - init
          check(
            layerDelta === (flags.reuseHistory ? 0 : 1),
            'cursor layer ' + code + ' ' + layerDelta,
          )
          chart.setTimeframe(5 * M)
          chart.setWindow(88700 * M, 89000 * M)
          chart.select(88800 * M)
          await frame()
          check(selected?.parent.time === 88800 * M, 'selection')
          emit('pointerdown', 260)
          emit('pointermove', 278, 1, true)
          await frame()
          const corrected = offset()
          check(
            flags.predictiveNavigation ? corrected > 0 && corrected <= 8 : corrected === 0,
            'offset ' + code + ' ' + corrected,
          )
          const dragged = exact()
          expectedView ??= dragged
          check(expectedView === dragged, 'prediction entered camera')
          emit('pointerup', 278)
          await frame()
          check(
            offset() === 0 && exact() === dragged && selected.parent.time === 88800 * M,
            'release',
          )
          const end = c.toDataURL()
          rollback ??= end
          check(end === rollback, 'settled pixels ' + code)
          matrix.push({ code, corrected, layerDelta })
        }
        const slide = async () => {
          chart.cancelGesture()
          chart.setWindow(88700 * M, 89000 * M)
          await frame()
          emit('pointerdown', 260)
          emit('pointermove', 278, 1, true)
          await frame()
          check(offset() > 0, 'predictor not armed')
        }
        for (const type of [
          'pointercancel',
          'lostpointercapture',
          'visibilitychange',
          'pinch',
          'reset',
          'pause',
          'mode',
        ]) {
          await slide()
          if (type === 'visibilitychange') document.dispatchEvent(new Event(type))
          else if (type === 'pinch') emit('pointerdown', 320, 2)
          else if (type === 'reset') chart.setPerformance({ blockCache: false })
          else if (type === 'pause') await pause(65)
          else if (type === 'mode') chart.cancelGesture()
          else emit(type, 278)
          await frame()
          check(offset() === 0, 'offset after ' + type)
        }
        chart.cancelGesture()
        chart.resetPerformance()
        const state = exact()
        await frame()
        check(
          profile() === '011' && exact() === state && selected.parent.time === 88800 * M,
          'reset lost view',
        )
        chart.setTimeframe(M)
        chart.setWindow(0, 87500 * M)
        await frame()
        chart.push({ ...bar(50200), high: 90, revision: 5 })
        await frame()
        const cleared = c.toDataURL()
        chart.setPerformance({ blockCache: false })
        await frame()
        check(c.toDataURL() === cleared && chart.inspect(50200 * M).high === 90, 'cache correction')
        chart.setPerformance({ predictiveNavigation: true })
        await slide()
        const count = paints
        chart.destroy()
        chart.destroy()
        await pause(55)
        check(!host.childElementCount && count === paints, 'orphan frame')
        return matrix
      })
      assert.deepEqual(errors, [])
      console.log(engine, JSON.stringify(results))
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
