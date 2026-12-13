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
        const root = document.getElementById('root'),
          M = 60000
        const check = (v, msg) => {
          if (!v) throw Error(msg)
        }
        let frames = 0,
          layers = 0,
          active = null
        const orig = CanvasRenderingContext2D.prototype.fillRect
        CanvasRenderingContext2D.prototype.fillRect = function (...args) {
          if (!this.canvas.isConnected && args[0] === 0 && args[1] === 0 && args[2] > 200) layers++
          return orig.apply(this, args)
        }
        const frame = () =>
          new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))
        const chart = createChart(root, {
          capacity: 500,
          onInspect() {
            frames++
          },
          onSelect(a) {
            active = a
          },
        })
        const c = root.firstChild
        const bar = (i, close = 10, rev = 0, high = 12, low = 8) => ({
          time: i * M,
          open: 10,
          close,
          low,
          high,
          revision: rev,
        })
        const history = Array.from({ length: 500 }, (_, i) => bar(i))
        history[485] = bar(485, 10, 1, 13)
        history[489] = bar(489, 10, 1, 12, 5)
        chart.setSeries('A', history)
        chart.setTimeframe(5 * M)
        await frame()
        const view = () => JSON.stringify(chart.viewport())
        const before = view()
        chart.select(485 * M)
        await frame()
        check(before === view() && active.order === 'high-first', 'selection changed the viewport')
        chart.push(bar(485, 10, 2, 14, 4))
        await frame()
        check(active.order === 'same-bucket' && active.parent.high === 14, 'late revision')
        chart.setHistory(history.filter((b) => b.time !== 487 * M))
        await frame()
        check(active.order === 'incomplete', 'gap')
        chart.push(bar(487))
        await frame()
        check(active.order === 'high-first' && active.bars.length === 5, 'backfill')
        chart.select(null)
        await frame()
        check(!active && view() === before, 'close')
        const snapshot = () => c.toDataURL()
        async function compare(reason) {
          await frame()
          const cached = snapshot()
          chart.resize()
          await frame()
          check(cached === snapshot(), 'pixel mismatch ' + reason)
        }
        const old = layers
        chart.push(bar(499, 11, 1))
        await frame()
        check(layers === old, 'history redraw on stable tail')
        await compare('tail')
        chart.push(bar(499, 11, 2, 45))
        await compare('new high')
        chart.pan(-1.2)
        await frame()
        const pinned = view(),
          first = frames
        for (let i = 3; i < 103; i++) chart.push(bar(499, 11, i, 45))
        await frame()
        check(frames === first && view() === pinned, 'invisible update painted')
        const i = Math.ceil(chart.viewport().start / M) + 6
        chart.push(bar(i, 10, 5, 72))
        await compare('visible aggregate')
        chart.push(bar(500, 11, 2, 56))
        await compare('eviction')
        chart.live()
        await compare('return to live')
        check(chart.inspect(500 * M).high === 56, 'new tail missing')
        const { x, y } = c.getBoundingClientRect()
        const event = (type, id, pos) =>
          c.dispatchEvent(
            new PointerEvent(type, {
              pointerId: id,
              pointerType: 'touch',
              clientX: x + pos,
              clientY: y + 100,
              button: 0,
            }),
          )
        const layerCount = layers
        c.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerType: 'mouse',
            clientX: x + 110,
            clientY: y + 60,
          }),
        )
        await frame()
        check(layers === layerCount, 'cursor redraws history')
        await compare('cursor')
        // Synthetic pointer events do not represent hardware pointer capture.
        c.setPointerCapture = () => {}
        const held = view()
        event('pointerdown', 1, 302)
        event('pointermove', 1, 304)
        event('pointerup', 1, 304)
        await frame()
        check(!!active && view() === held, 'touch jitter panned')
        chart.select(null)
        await frame()
        event('pointerdown', 2, 200)
        event('pointerdown', 3, 290)
        event('pointermove', 2, 180)
        event('pointerup', 2, 180)
        event('pointerup', 3, 290)
        await frame()
        check(!active && view() !== held, 'pinch selected a bar')
        event('pointerdown', 4, 200)
        event('pointercancel', 4, 200)
        event('pointerup', 4, 200)
        await frame()
        check(!active, 'cancel selected a bar')
        chart.resize(430, 310)
        await frame()
        check(c.width === 860 && c.height === 620, 'DPR resize')
        chart.setTimeframe(M)
        chart.select(499 * M)
        await frame()
        check(!active, 'base resolution selected')
        chart.destroy()
        chart.destroy()
        check(!root.childElementCount, 'chart remained after destroy')
        return { frames, layers }
      })
      assert.deepEqual(errors, [])
      console.log('PASS', engine, results)
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
