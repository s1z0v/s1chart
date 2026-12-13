import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const server = createServer(async (req, res) => {
  if (req.url === '/')
    return res.end('<!doctype html><div id="root" style="width:930px;height:380px"></div>')
  if (!/^\/(index|src\/[a-z]+)\.js$/.test(req.url)) return res.writeHead(404).end()
  res.setHeader('Content-Type', 'text/javascript')
  res.end(await readFile(new URL('..' + req.url, import.meta.url)))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const hz = Number(process.env.HZ || 60)
if (![60, 120].includes(hz)) throw Error('Use HZ=60 or HZ=120')
const browser =
  hz === 120
    ? await pw.firefox.launch({ firefoxUserPrefs: { 'layout.frame_rate': 120 } })
    : await pw.chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('http://127.0.0.1:' + server.address().port)
  const results = await page.evaluate(async (hz) => {
    const { createChart } = await import('/index.js')
    const frame = requestAnimationFrame.bind(window)
    const next = () => new Promise((resolve) => frame(resolve))
    const now = () => performance.now()
    let cost = 0
    window.requestAnimationFrame = (fn) =>
      frame((t) => {
        const start = now()
        fn(t)
        cost += now() - start
      })
    const M = 60000,
      host = document.querySelector('#root'),
      chart = createChart(host, { capacity: 140000 })
    const c = host.firstChild
    c.setPointerCapture = () => {}
    const bar = (i, revision = 0) => ({
      time: i * M,
      open: 10,
      low: 8,
      high: 12,
      close: 10 + Math.sin(i * 0.2 + revision),
      revision,
    })
    const bars = Array.from({ length: 130000 }, (_, i) => bar(i)).filter(
      (b) => b.time % (4103 * M) !== 0,
    )
    const position = (i) => 465 + 100 * Math.sin((i * Math.PI) / 36)
    function emit(type, i) {
      const x = position(i),
        t = now()
      const e = new PointerEvent(type, {
        clientX: x,
        clientY: 180,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
      })
      const batch = [2, 1, 0].map((j) => ({
        clientX: position(i - (j * 8 * hz) / 1000),
        clientY: 180,
        timeStamp: t - j * 8,
      }))
      Object.defineProperty(e, 'getCoalescedEvents', { value: () => batch })
      c.dispatchEvent(e)
    }
    const runs = [],
      order = [3, 7, 0, 4, 2, 6, 1, 5]
    let reference
    for (let repeat = 0; repeat < 3; repeat++)
      for (let k = 0; k < 8; k++) {
        const n = order[(k + 3 * repeat) % 8],
          code = n.toString(2).padStart(3, '0')
        chart.setPerformance({
          predictiveNavigation: !!(n & 4),
          reuseHistory: !!(n & 2),
          blockCache: !!(n & 1),
        })
        chart.setSeries('A', bars)
        chart.setWindow(15000 * M, 115000 * M)
        await next()
        emit('pointerdown', 0)
        let t = await next()
        const js = [],
          interval = [],
          offset = []
        for (let i = 1; i <= 108; i++) {
          cost = 0
          const start = now()
          if (i === 25 || i === 85) chart.push(bar(65000, i))
          emit('pointermove', i)
          const dispatch = now() - start
          const current = await next()
          const dx = chart.coordinates().offsetPx
          if (i > 12) {
            js.push(dispatch + cost)
            interval.push(current - t)
            offset.push(dx)
          }
          t = current
        }
        emit('pointerup', 108)
        await next()
        if (chart.coordinates().offsetPx !== 0) throw Error('residual offset')
        const snapshot = JSON.stringify([chart.viewport(), chart.inspect(65000 * M), c.toDataURL()])
        reference ??= snapshot
        if (snapshot !== reference) throw Error('release mismatch ' + code)
        const corrected = offset.filter((v) => v !== 0).length
        if (!!(n & 4) !== !!corrected || offset.some((x) => Math.abs(x) > 8))
          throw Error('invalid P ' + code)
        runs.push({ code, repeat, js, interval, corrected })
      }
    chart.destroy()
    window.requestAnimationFrame = frame
    return runs
  }, hz)
  if (errors.length) throw Error(errors.join(', '))
  const p = (a, q) =>
    +a
      .slice()
      .sort((a, b) => a - b)
      [Math.ceil(a.length * q) - 1].toFixed(3)
  const rows = Array.from({ length: 8 }, (_, i) => {
    const code = i.toString(2).padStart(3, '0'),
      r = results.filter((x) => x.code === code)
    const times = r.flatMap((x) => x.interval),
      js = r.flatMap((x) => x.js)
    return {
      code,
      frames: times.length,
      js95: p(js, 0.95),
      raf50: p(times, 0.5),
      raf95: p(times, 0.95),
      over12_5: times.filter((t) => t > 12.5).length,
      raf99: p(times, 0.99),
      max: p(times, 1),
      over25: times.filter((x) => x > 25).length,
      corrected: r.reduce((s, x) => s + x.corrected, 0),
    }
  })
  console.table(rows)
  if (process.argv[2])
    await writeFile(
      process.argv[2],
      JSON.stringify(
        { browser: browser.version(), hz, dpr: 2, releaseMatches: results.length, rows, results },
        null,
        2,
      ),
    )
} finally {
  await browser.close()
  server.close()
}
