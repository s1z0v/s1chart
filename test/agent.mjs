import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = process.env.DEMO_URL || 'http://127.0.0.1:8792/demo/index.html'
async function check(engine, touch) {
  const browser = await pw[engine].launch()
  try {
    const page = await browser.newPage({
      viewport: { width: touch ? 390 : 1280, height: 840 },
      hasTouch: touch,
    })
    page.setDefaultTimeout(6500)
    const errors = [],
      unexpected = [],
      workers = [],
      requests = [],
      sockets = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      requests.push(r.url())
      if (
        new URL(r.url()).origin !== new URL(root).origin ||
        r.method() !== 'GET' ||
        ['xhr', 'fetch', 'ping'].includes(r.resourceType())
      )
        unexpected.push(r.url())
    })
    page.on('worker', (w) => workers.push(w.url()))
    page.on('websocket', (w) => sockets.push(w.url()))
    let copied = '',
      deny = false,
      downloads = 0
    page.on('download', () => downloads++)
    await page.exposeFunction('fakeCopy', (s) => {
      if (deny) throw Error('blocked')
      copied = s
    })
    await page.addInitScript((touch) => {
      const clipboard = { writeText: (s) => window.fakeCopy(s) }
      if (touch && window.ClipboardItem)
        clipboard.write = async ([item]) => {
          const blob = await item.getType('text/plain')
          return window.fakeCopy(await blob.text())
        }
      Object.defineProperty(navigator, 'clipboard', { value: clipboard })
    }, touch)
    const press = (selector) => page.locator(selector)[touch ? 'tap' : 'click']()
    const action = (name) =>
      page.getByRole('button', { name, exact: true })[touch ? 'tap' : 'click']()
    const save = async () => {
      const [dl] = await Promise.all([page.waitForEvent('download'), action('Save JSON')])
      return JSON.parse(await readFile(await dl.path(), 'utf8'))
    }
    await page.goto(new URL('/examples/harness.html', root).href)
    await press('#verify')
    await page.getByText(/17 checks passed/).waitFor()
    assert.equal(sockets.length, 0)
    requests.length = 0
    await page.goto(root)
    await page.waitForSelector('#status[data-ok=true]')
    assert(!requests.some((x) => x.endsWith('/agent.js')))
    assert.equal(copied, '')
    assert.equal(await page.locator('#edge + #copy-group').isVisible(), !touch)
    await press('#example')
    await page.waitForSelector('#lens:visible')
    if (touch) await press('#more')
    await action('Copy view')
    await page
      .locator('#copy-status')
      .getByText(/^Copied/)
      .waitFor()
    assert(await page.locator('#lens').isVisible())
    const view = JSON.parse(copied)
    assert.equal(view.scope, 'view')
    assert(view.count > 0)
    deny = true
    await action('Copy view')
    await page
      .locator('#copy-status')
      .getByText(/^Clipboard unavailable/)
      .waitFor()
    assert(await page.locator('#lens').isVisible())
    deny = false
    copied = ''
    await action('Copy options')
    await page.waitForSelector('#export-panel button:visible')
    assert.equal(copied, '')
    assert.equal(downloads, 0)
    assert.equal(sockets.length, 1)
    const all = await save()
    assert.equal(all.scope, 'view')
    assert.equal(all.symbol, 'TEST/USD')
    assert(all.count > 3 && all.count < 1000)
    await action('Select range')
    const shield = page.locator('#stage > div:not(#chart)')
    const box = await shield.boundingBox()
    assert(box?.width > 100)
    const x = (f) => box.x + box.width * f,
      y = box.y + box.height / 2
    if (touch) await page.touchscreen.tap(x(0.38), y)
    else {
      await page.mouse.move(x(0.6), y)
      await page.mouse.down()
      await page.mouse.move(x(0.3), y, { steps: 6 })
      await page.mouse.up()
    }
    await page.getByRole('button', { name: 'Copy selection' }).waitFor()
    const data = await save()
    assert.equal(data.scope, 'selection')
    assert(touch ? data.count === 1 : data.count > 1 && data.count < all.count)
    assert.deepEqual(
      data.candles,
      all.candles.filter((b) => b.time >= data.range.from && b.time < data.range.to),
    )
    const highlight = page.locator('#stage > span[aria-hidden]')
    const before = await highlight.boundingBox()
    assert(before && before.width > 0)
    if (touch) await page.locator('#chart canvas').press('+')
    else await press('#in')
    await page.waitForFunction(
      (w) => document.querySelector('#stage > span[aria-hidden]').getBoundingClientRect().width > w,
      before.width,
    )
    assert.deepEqual(await save(), data)
    await action('Copy selection')
    await page
      .locator('#export-panel')
      .getByText(/^Copied/)
      .waitFor()
    assert.deepEqual(JSON.parse(copied), data)
    if (touch) await press('#more')
    await action('Copy view')
    await page.waitForFunction(() =>
      document.querySelector('#copy-status').textContent.startsWith('Copied'),
    )
    assert.equal(JSON.parse(copied).scope, 'view')
    if (touch) await page.keyboard.press('Escape')
    assert.deepEqual(await save(), data)
    deny = true
    await action('Copy selection')
    await page
      .locator('#export-panel')
      .getByText(/^Clipboard unavailable/)
      .waitFor()
    await page.keyboard.press('Escape')
    await action('Select range')
    await page.keyboard.press('Escape')
    assert.equal(await highlight.count(), 0)
    assert.equal(await shield.count(), 0)
    await action('Select range')
    await press('[data-min="5"]')
    assert.equal(await shield.count(), 0)
    assert.equal(await page.locator('#export-panel button').count(), 0)
    if (touch) await press('#more')
    await action('Copy options')
    assert.equal((await save()).periodMs, 300000)
    await action('Select range')
    if (touch) await press('#more')
    await press('#level')
    assert.equal(await shield.count(), 0)
    assert.equal(await page.locator('#export-panel button').count(), 0)
    assert.equal(sockets.length, 1)
    await page.goto('about:blank')
    await page.goto(root + '#agent')
    await page.waitForSelector('#export-panel button:visible')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await action('Select range')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(
      await page
        .locator(
          '#stage canvas:not(#ink):not(#projection),#export-panel button,#stage>div:not(#chart)',
        )
        .count(),
      0,
    )
    assert.deepEqual(unexpected, [])
    assert.deepEqual(workers, [])
    assert.deepEqual(errors, [])
    console.log(
      engine,
      touch ? 'touch' : 'mouse',
      '17 public checks, opt-in, export, scope, clipboard, cleanup OK',
    )
  } finally {
    await browser.close()
  }
}
for (const [name, touch] of [
  ['chromium', false],
  ['chromium', true],
  ['webkit', true],
  ['firefox', false],
])
  await check(name, touch)
