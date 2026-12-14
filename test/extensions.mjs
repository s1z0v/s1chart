import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const url = process.env.DEMO_URL || 'http://127.0.0.1:8792/demo/index.html'
async function check(engine, touch) {
  const browser = await pw[engine].launch()
  try {
    const page = await browser.newPage({
      viewport: { width: touch ? 390 : 1200, height: 844 },
      hasTouch: touch,
    })
    const errors = []
    page.on('pageerror', (e) => console.log(e.message) || errors.push(e.message))
    page.setDefaultTimeout(7000)
    await page.addInitScript(() => {
      const stats = (window.metrics = {
        workers: 0,
        intervals: 0,
        requests: 0,
        pending: 0,
        streams: 0,
      })
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          stats.workers++
        }
        terminate() {
          stats.workers--
          super.terminate()
        }
      }
      const ids = new Set(),
        begin = window.setInterval,
        end = window.clearInterval
      window.setInterval = (...args) => {
        const id = begin(...args)
        ids.add(id)
        stats.intervals = ids.size
        return id
      }
      window.clearInterval = (id) => {
        ids.delete(id)
        stats.intervals = ids.size
        return end(id)
      }
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args)
          stats.streams++
          this.addEventListener('close', () => stats.streams--)
        }
      }
      const fetch = window.fetch
      window.fetch = (path, options) => {
        if (!String(path).endsWith('/forecast')) return fetch(path, options)
        stats.requests++
        stats.pending++
        return new Promise((resolve) => {
          const { start, step } = JSON.parse(options.body)
          window.finishForecast = () => {
            stats.pending--
            resolve({
              ok: true,
              json: async () => ({
                model: 'Kronos-base',
                cutoff: start + 128 * step,
                step,
                paths: Array.from({ length: 24 }, () => Array(12).fill(125)),
              }),
            })
          }
          options.signal.addEventListener('abort', () => {
            stats.pending--
            // Simulate a response racing with cancellation.
            setTimeout(() => resolve({ ok: true, json: async () => ({ paths: [] }) }), 50)
          })
        })
      }
    })
    let config
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const script = document.querySelector('script[data-extensions]')
        if (!script) return
        observer.disconnect()
        if (sessionStorage.getItem('fixture') !== null)
          script.dataset.extensions = sessionStorage.getItem('fixture')
      })
      observer.observe(document, { childList: true, subtree: true })
    })
    const press = (s) => page.locator(s)[touch ? 'tap' : 'click']()
    const open = async (hash) => {
      if (config !== undefined)
        await page.evaluate((v) => sessionStorage.setItem('fixture', v), config)
      await page.goto('about:blank')
      await page.goto(url + '#' + hash)
      await page.waitForSelector('#status[data-ok=true]')
      await page.waitForTimeout(150)
    }
    const metrics = () => page.evaluate(() => window.metrics)
    const quiet = async () => {
      assert.ok(await page.locator('#kronos-busy').isHidden())
      assert.deepEqual(await metrics(), {
        workers: 0,
        intervals: 0,
        requests: 0,
        pending: 0,
        streams: 1,
      })
      assert.equal(
        await page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .some((r) => /\/(analog|worker)\.js|cache-info|forecast/.test(r.name)),
        ),
        false,
      )
    }
    await open('')
    await quiet()
    assert.deepEqual(
      await page.locator('#dock button:visible').evaluateAll((list) => list.map((b) => b.id)),
      touch
        ? ['pan', 'example', 'kronos', 'more']
        : ['pan', 'example', 'kronos', 'patterns', 'level'],
    )
    await press('#guide')
    await quiet()
    assert.deepEqual(
      await page
        .locator('#catalog button:visible')
        .evaluateAll((list) => list.map((b) => b.dataset.tool)),
      ['dejavu', 'level', 'example', 'kronos'],
    )
    const help = async (trigger, text) => {
      const card = page.locator('#help-card')
      await press(trigger)
      await card.waitFor({ state: 'visible' })
      assert.match(await card.innerText(), text)
      const box = await card.boundingBox()
      const view = page.viewportSize()
      assert.ok(
        box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= view.width &&
          box.y + box.height <= view.height,
      )
      if (touch) await press(trigger)
      else await page.keyboard.press('Escape')
      assert.ok(await card.isHidden())
      assert.ok(await page.locator('#inspector').isVisible())
    }
    await help('#intro .info', /Chart tools/)
    if (touch) await press('#more')
    await press('#patterns')
    assert.equal(await page.getAttribute('#patterns', 'aria-pressed'), 'true')
    await page.waitForSelector('#past option:nth-child(4)', { state: 'attached' })
    await help('#intro .info', /Market Déjà Vu/)
    await page.selectOption('#past', '2')
    const current = await page.locator('#past').getAttribute('title')
    for (const s of ['#parallel', '#compare', '#reveal']) {
      await press(s)
      assert.equal(await page.locator('#past').getAttribute('title'), current)
      assert.equal((await metrics()).workers, 1)
    }
    await press('#parallel')
    await help('#intro .info', /Parallel Futures/)
    if (touch) {
      const initial = page.viewportSize()
      await page.setViewportSize({ width: 568, height: 320 })
      for (const [button, graph] of [
        ['#compare', '#contour'],
        ['#parallel', '.rates'],
      ]) {
        await press(button)
        await page.waitForSelector(graph + ':visible')
        const panel = await page.locator('#inspector').boundingBox()
        const plot = await page.locator(graph).boundingBox()
        assert.ok(plot.y >= panel.y && plot.y + plot.height <= panel.y + panel.height)
      }
      await page.setViewportSize(initial)
    }
    await press('#sketch-tab')
    await page.waitForSelector('#draw-prompt:visible')
    await help('#intro .info', /Draw to Search/)
    assert.equal((await metrics()).workers, 0)
    await press('#compare')
    await page.waitForSelector('#contour:visible')
    assert.equal((await metrics()).workers, 1)
    await press('#close-panel')
    assert.equal((await metrics()).workers, 0)
    assert.equal((await metrics()).intervals, 0)
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++)
        for (const id of ['dejavu', 'futures', 'kronos', 'close-panel'])
          document.getElementById(id).click()
    })
    await page.waitForTimeout(200)
    assert.equal((await metrics()).workers, 0)
    assert.equal((await metrics()).intervals, 0)
    assert.equal((await metrics()).pending, 0)
    for (const hash of ['kronos', 'replay']) {
      await open(hash)
      await page.waitForFunction(() => window.metrics.pending === 1)
      await help('#intro .info', /Live forecast/)
      const busy = page.locator('#kronos-busy')
      assert.ok(await busy.isVisible())
      assert.match(await busy.innerText(), hash === 'kronos' ? /Next 12 candles/ : /History test/)
      const plot = await page.locator('#chart').boundingBox()
      const banner = await busy.boundingBox()
      assert.ok(banner.x >= plot.x && banner.x + banner.width <= plot.x + plot.width - 72)
      assert.equal(await busy.evaluate((node) => getComputedStyle(node).pointerEvents), 'none')
      await press(hash === 'kronos' ? '#replay' : '#now')
      await page.waitForTimeout(120)
      assert.equal((await metrics()).pending, 1)
      assert.match(await busy.innerText(), hash === 'kronos' ? /History test/ : /Next 12 candles/)
      assert.ok(await busy.isVisible())
      await press('#close-panel')
      await page.waitForTimeout(120)
      assert.ok(await busy.isHidden())
      assert.equal((await metrics()).pending, 0)
      assert.equal((await metrics()).streams, 1)
      assert.ok(await page.locator('#inspector').isHidden())
    }
    await page.evaluate(() => {
      const fetch = window.fetch
      window.fetch = (path, options) => {
        if (!String(path).endsWith('/forecast')) return fetch(path, options)
        window.fetch = fetch
        return Promise.resolve({ ok: false })
      }
    })
    await press('#kronos')
    await page.waitForSelector('#retry:visible')
    assert.ok(await page.locator('#kronos-busy').isHidden())
    await press('#retry')
    await page.waitForSelector('#kronos-busy:visible')
    await press('#close-panel')
    assert.ok(await page.locator('#kronos-busy').isHidden())
    config = ''
    for (const id of ['kronos', 'futures', 'guide', 'xray', 'level', 'draw', 'agent']) {
      await open(id)
      await quiet()
      assert.ok(await page.locator('#copy-group').isHidden())
      assert.ok(await page.locator('#inspector').isHidden())
      assert.deepEqual(
        await page.locator('#dock button:visible').evaluateAll((list) => list.map((b) => b.id)),
        ['pan'],
      )
    }
    config = 'dejavu'
    await open('dejavu')
    await page.waitForSelector('#match-date:visible')
    assert.ok(await page.locator('#parallel').isHidden())
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await page.waitForFunction(() => window.metrics.streams === 0)
    assert.equal((await metrics()).workers, 0)
    assert.equal((await metrics()).intervals, 0)
    assert.equal(await page.locator('#chart canvas').count(), 0)
    // A slow model must finish even when the next bar arrives before its response.
    config = 'kronos'
    await page.addInitScript(() => {
      const bar = (i) => ({ time: i * 60000, open: 123, high: 126, low: 122, close: 124 })
      window.WebSocket = class extends EventTarget {
        static OPEN = 1
        static CLOSING = 2
        readyState = 1
        constructor() {
          super()
          const send = (frame) =>
            this.onmessage?.({ data: JSON.stringify({ symbol: 'TEST/USD', ...frame }) })
          window.advance = () => send({ type: 'update', value: bar(301) })
          queueMicrotask(() =>
            send({ type: 'history', bars: Array.from({ length: 301 }, (_, i) => bar(i)) }),
          )
        }
        close() {
          this.readyState = 3
          this.dispatchEvent(new Event('close'))
        }
      }
    })
    await open('kronos')
    await page.waitForFunction(() => window.metrics.pending === 1)
    await page.evaluate(async () => {
      window.advance()
      // Allow the chart to paint the new candle before the outstanding fetch resolves.
      await new Promise(requestAnimationFrame)
    })
    assert.equal((await metrics()).requests, 1)
    await page.evaluate(() => window.finishForecast())
    await page.waitForSelector('#freeze:visible')
    await page.waitForFunction(() => document.querySelector('#actual-price').textContent === '1 of 12')
    assert.equal((await metrics()).requests, 1)
    assert.equal(await page.locator('#freeze').innerText(), 'Refresh forecast')
    await press('#freeze')
    await page.waitForFunction(() => window.metrics.requests === 2 && window.metrics.pending === 1)
    await page.evaluate(() => window.finishForecast())
    await page.waitForSelector('#freeze:visible')
    assert.equal(await page.locator('#freeze').innerText(), 'Track live prices')
    assert.ok(await page.locator('#observed').isHidden())
    await press('#close-panel')
    assert.equal((await metrics()).pending, 0)
    assert.deepEqual(errors, [])
    console.log(
      'PASS',
      engine,
      touch ? 'touch' : 'desktop',
      'extensions, catalog, common worker, cancellation, delayed forecast, partial and empty config, cleanup',
    )
  } finally {
    await browser.close()
  }
}
for (const [engine, touch] of [
  ['chromium', false],
  ['chromium', true],
  ['webkit', true],
  ['firefox', false],
])
  await check(engine, touch)
