import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const url = new URL('/examples/multi-chart.html', process.env.DEMO_URL || 'http://127.0.0.1:8792/')

// Observe resources from the outside. No imports of chart internals or price series.
function meter() {
  const sockets = new Map(),
    opened = {},
    timers = new Set(),
    observers = new Set()
  let handlers = 0
  const listen = EventTarget.prototype.addEventListener
  EventTarget.prototype.addEventListener = function (kind, fn, options) {
    if (options?.signal && !options.signal.aborted) {
      handlers++
      listen.call(options.signal, 'abort', () => handlers--, { once: true })
    }
    return listen.call(this, kind, fn, options)
  }
  const start = window.setTimeout,
    cancel = window.clearTimeout
  window.setTimeout = (fn, delay, ...args) => {
    const id = start(() => {
      timers.delete(id)
      fn(...args)
    }, delay)
    timers.add(id)
    return id
  }
  window.clearTimeout = (id) => {
    timers.delete(id)
    cancel(id)
  }
  window.ResizeObserver = class extends ResizeObserver {
    observe(...args) {
      observers.add(this)
      return super.observe(...args)
    }
    disconnect() {
      observers.delete(this)
      return super.disconnect()
    }
  }
  window.WebSocket = class extends WebSocket {
    constructor(url) {
      super(url)
      const key = new URL(url).pathname
      opened[key] = (opened[key] || 0) + 1
      sockets.set(this, key)
      this.addEventListener('close', () => sockets.delete(this))
    }
  }
  window.probe = () => ({
    sockets: [...sockets.values()].sort(),
    timers: timers.size,
    handlers,
    observers: observers.size,
    canvases: document.querySelectorAll('canvas').length,
  })
  window.opens = opened
  window.drop = (key) => [...sockets].find(([, path]) => path === key)[0].close()
}
async function check(browser, engine, touch) {
  const page = await browser.newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 1320, height: 860 },
    hasTouch: touch,
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(8000)
  try {
    await page.addInitScript(meter)
    await page.goto(url.href)
    const press = (sel) => page.locator(sel)[touch ? 'tap' : 'click']()
    const ready = (ids) =>
      page.waitForFunction(
        (ids) => {
          const p = window.probe()
          return (
            p.sockets.join() === ids.map((id) => '/feed/' + id).join() &&
            p.timers === ids.length &&
            p.observers === ids.length &&
            p.canvases === ids.length &&
            ids.every(
              (id) =>
                document.querySelector('#' + id + ' [data-state=streaming]') &&
                +document.querySelector('#' + id + ' .price').textContent > 0,
            )
          )
        },
        [...ids],
      )
    const metrics = () => page.evaluate(() => window.probe())
    const state = (id) => page.locator('#' + id + ' .caption').innerText()
    const nextB = async () => {
      const price = await page.innerText('#B .price')
      await page.waitForFunction(
        (old) =>
          +document.querySelector('#B .price').textContent > 0 &&
          document.querySelector('#B .price').textContent !== old,
        price,
      )
    }
    const fit = async (n) => {
      assert.equal(await page.locator('canvas:visible').count(), n)
      await page.waitForFunction(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('canvas')].every(
            (c) =>
              c.clientWidth > 200 &&
              Math.abs(c.width - c.clientWidth * devicePixelRatio) <= 1 &&
              c.height >= 140,
          ),
      )
    }
    await ready('AB')
    await fit(2)
    const initial = await metrics()
    const a = await page.locator('#A canvas').boundingBox(),
      b = await page.locator('#B canvas').boundingBox()
    assert(touch ? b.y > a.y + a.height : b.x > a.x + a.width)
    const other = await page.locator('#B canvas').elementHandle()
    await press('#A [data-op=in]')
    await page.selectOption('#A select', '15')
    await page.locator('#A canvas').press('ArrowLeft')
    await page.waitForFunction(() =>
      document.querySelector('#A .view').textContent.startsWith('History'),
    )
    assert.equal(await page.inputValue('#B select'), '5')
    assert.match(await state('B'), /Latest · 85 bars/)
    await press('#A .toggle')
    await ready('B')
    await nextB()
    await page.locator('#B canvas').press('ArrowLeft')
    await page.waitForFunction(() =>
      document.querySelector('#B .view').textContent.startsWith('History'),
    )
    const camera = await state('B')
    await press('#A .toggle')
    await ready('AB')
    assert.equal(await page.inputValue('#A select'), '15')
    assert.equal(await state('B'), camera)
    assert(await other.evaluate((c) => c.isConnected))
    assert.deepEqual(await metrics(), initial)
    await press('#B [data-op=live]')
    await press('#add')
    await ready('ABC')
    await fit(3)
    await press('#add')
    await ready('ABCD')
    await fit(4)
    const full = await metrics()
    const prices = await page.locator('.price').allTextContents()
    prices.forEach((p, i) => assert(+p > 145 * (i + 1) && +p < 170 * (i + 1)))
    assert(await page.isDisabled('#add'))
    await page.setViewportSize(touch ? { width: 320, height: 640 } : { width: 1060, height: 740 })
    await fit(4)
    await page.evaluate(() => window.drop('/feed/A'))
    await page.waitForSelector('#A [data-state=reconnecting]')
    await ready('ABCD')
    await nextB()
    assert.deepEqual(await metrics(), full)
    assert.equal(await page.evaluate(() => window.opens['/feed/A']), 3)
    await press('#C [data-op=pause]')
    await page.waitForFunction(() => {
      const p = window.probe()
      return p.sockets.join() === '/feed/A,/feed/B,/feed/D' && p.timers === 3
    })
    assert.equal((await metrics()).canvases, 4)
    assert.equal((await metrics()).observers, 4)
    assert.equal(await page.innerText('#C .state'), 'Paused')
    await press('#C [data-op=pause]')
    await ready('ABCD')
    for (let i = 0; i < 4; i++) {
      await press('#A .toggle')
      await ready('BCD')
      await press('#A .toggle')
      await ready('ABCD')
      assert.deepEqual(await metrics(), full)
    }
    assert.equal(await page.evaluate(() => window.opens['/feed/B']), 1)
    await press('#close-all')
    await ready('')
    const empty = await metrics()
    assert.equal(empty.handlers, 5)
    await press('#A .toggle')
    await ready('A')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await ready('')
    assert.deepEqual(await metrics(), {
      sockets: [],
      timers: 0,
      handlers: 0,
      observers: 0,
      canvases: 0,
    })
    assert.deepEqual(errors, [])
    console.log(
      'PASS',
      engine,
      touch ? 'touch' : 'desktop',
      '2/3/4 panels, B updated, A reconnected, 4 cycles, cleanup',
      JSON.stringify(await metrics()),
    )
  } catch (err) {
    console.error(engine, touch, errors, await page.evaluate(() => window.probe?.()))
    throw err
  } finally {
    await page.close()
  }
}
for (const engine of ['chromium', 'webkit', 'firefox']) {
  const browser = await pw[engine].launch()
  try {
    await Promise.all([check(browser, engine, false), check(browser, engine, true)])
  } finally {
    await browser.close()
  }
}
