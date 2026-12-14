import { createRequire } from 'node:module'
const { chromium, webkit, firefox } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright',
)
import assert from 'node:assert/strict'

async function mobileLens(p) {
  await p.setViewportSize({ width: 320, height: 568 })
  await p.goto(process.env.DEMO_URL || 'http://127.0.0.1:8792/demo/index.html')
  await p.waitForSelector('#example:enabled')
  await p.locator('[data-min="5"]').tap()
  const tapBar = async (fraction) => {
    const rect = await p.locator('#chart canvas').boundingBox()
    await p.touchscreen.tap(rect.x + (rect.width - 72) * fraction, rect.y + rect.height / 2)
  }
  const check = async () => {
    // Check before touching the detail canvas. Locator.tap can scroll it into view.
    await p.waitForSelector('#detail:visible')
    const panel = await p.locator('#inspector').boundingBox()
    const bars = await p.locator('#detail').boundingBox()
    const title = await p.locator('.lens-title').boundingBox()
    assert.ok(bars.y >= panel.y && bars.y + bars.height <= panel.y + panel.height)
    assert.ok(bars.y + bars.height <= title.y)
    assert.ok(await p.locator('#intro').isHidden())
    await p.touchscreen.tap(bars.x + bars.width / 2, bars.y + bars.height / 2)
    assert.match(await p.innerText('#values'), /O .+H .+L .+C /)
  }
  await tapBar(0.35)
  await check()
  const first = await p.textContent('#range-times')
  await p.locator('#range').tap()
  assert.ok(
    await p.locator('#inspector').evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight
      return panel.scrollTop > 0
    }),
  )
  await tapBar(0.65)
  await p.waitForFunction(
    (old) => document.querySelector('#range-times').textContent !== old,
    first,
  )
  await check()
  await p.setViewportSize({ width: 667, height: 375 })
  await check()
  await p.locator('#dismiss').tap()
  await p.waitForSelector('#lens', { state: 'hidden' })
}

async function test(engine, w, touch = false) {
  const b = await engine.launch()
  try {
    const p = await b.newPage({
      viewport: { width: w, height: w < 500 ? 844 : 900 },
      hasTouch: true,
    })
    const errors = []
    p.on('pageerror', (e) => {
      console.log(e.message)
      errors.push(e.message)
    })
    p.setDefaultTimeout(4500)
    await p.goto((process.env.DEMO_URL || 'http://127.0.0.1:8792/demo/index.html') + '#level')
    await p.waitForSelector('#counts span')
    await p.waitForTimeout(160)
    const c = p.locator('#chart canvas')
    const get = async () => {
      const box = await c.boundingBox()
      return (x, y) => [
        Math.round(box.x + (box.width - 72) * x),
        Math.round(box.y + (box.height - 31) * y),
      ]
    }
    const drag = async (coords) => {
      if (touch) {
        const cd = await p.context().newCDPSession(p)
        for (let i = 0; i < coords.length; i++) {
          const [x, y] = coords[i]
          await cd.send('Input.dispatchTouchEvent', {
            type: i ? 'touchMove' : 'touchStart',
            touchPoints: [{ x, y }],
          })
        }
        await cd.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await cd.detach()
      } else {
        await p.mouse.move(...coords[0])
        await p.mouse.down()
        for (let pt of coords.slice(1)) await p.mouse.move(...pt, { steps: 5 })
        await p.mouse.up()
      }
      await p.waitForTimeout(130)
    }
    let pt = await get()
    const original = await p.locator('#story-title').innerText()
    for (const y of [0.62, 0.43, 0.55, 0.3, 0.71, 0.8]) {
      await drag([pt(0.43, 0.5), pt(0.43, y)])
      if ((await p.locator('#strip button').count()) >= 2) break
    }
    assert.notEqual(original, await p.locator('#story-title').innerText())
    console.log(engine.name(), w, original, await p.locator('#story-title').innerText())
    await p.locator('#strip button').first().tap()
    await p.waitForTimeout(100)
    const price = await p.locator('#story-title').innerText()
    await p.click('#inside')
    await p.waitForSelector('#lens:visible')
    await p.click('#range')
    assert.match(await p.locator('#range-times').innerText(), /UTC/)
    await p.click('#dismiss')
    await p.waitForSelector('#story:visible')
    assert.equal(await p.locator('#strip [aria-pressed=true]').count(), 1)
    assert.equal(await p.locator('#story-title').innerText(), price)
    if (w <= 700) await p.click('#more')
    await p.click('#patterns')
    await p.click('#sketch-tab')
    await p.waitForSelector('#draw[aria-pressed=true]', { state: 'attached' })
    pt = await get()
    await drag([pt(0.12, 0.7), pt(0.25, 0.27), pt(0.38, 0.56), pt(0.5, 0.32), pt(0.61, 0.7)])
    await p.waitForSelector('#cards button')
    assert.equal(await p.locator('#cards button').count(), 3)
    const currentTimes = () =>
      p
        .locator('#cards button')
        .evaluateAll((list) => list.map((b) => b.title))
        .then((list) => list.map((t) => Date.parse(t.replace(' · ', ' '))))
    const first = await currentTimes()
    assert.ok(first[0] > first[1] && first[1] > first[2])
    assert.match(await p.innerText('#sketch-position'), /^1-3 of /)
    const press = (id) => p.locator('#' + id)[touch ? 'tap' : 'click']()
    await press('sketch-next')
    await p.waitForFunction(() =>
      document.querySelector('#sketch-position').textContent.startsWith('4-'),
    )
    const older = await currentTimes()
    assert.ok(older[0] < first[2])
    await press('sketch-prev')
    await p.waitForFunction(() =>
      document.querySelector('#sketch-position').textContent.startsWith('1-'),
    )
    assert.deepEqual(await currentTimes(), first)
    await p.selectOption('#sketch-sort', 'score')
    await p.waitForTimeout(80)
    const scores = (await p.locator('#cards b').allInnerTexts()).map(parseFloat)
    assert.ok(scores[0] >= scores[1] && scores[1] >= scores[2])
    await p.locator('#cards button').nth(1).tap()
    await p.waitForSelector('#undo:visible')
    await p.waitForFunction(
      () =>
        document.querySelector('#cards button:nth-child(2)').getAttribute('aria-pressed') ===
        'true',
    )
    assert.match(await p.innerText('#readout'), /%|available/)
    await press('future')
    await p.waitForFunction(() => document.querySelector('#future').textContent === 'Show next 8')
    await press('future')
    await p.waitForFunction(() => document.querySelector('#future').textContent === 'Hide next 8')
    await p.click('#undo')
    await p.waitForSelector('#undo', { state: 'hidden' })
    await p.click('#redraw')
    await p.waitForSelector('#matches', { state: 'hidden' })
    pt = await get()
    await p.mouse.move(...pt(0.1, 0.3))
    await p.mouse.down()
    await p.mouse.move(...pt(0.42, 0.6), { steps: 7 })
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await p.waitForTimeout(100)
    assert(await p.locator('#matches').isHidden())
    await p.keyboard.press('Escape')
    await p.waitForSelector('#pan[aria-pressed="true"]')
    assert.equal(await p.evaluate(() => document.body.scrollWidth), w)
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(await p.locator('#chart canvas').count(), 0)
    assert.equal(await p.locator('#ink').evaluate((node) => node.width), 0)
    if (w < 500) await mobileLens(p)
    assert.deepEqual(errors, [])
    console.log('PASS', engine.name(), w)
  } finally {
    await b.close()
  }
}
;(async () => {
  for (const [e, w, t] of [
    [chromium, 1180],
    [chromium, 390, true],
    [webkit, 375],
    [firefox, 820],
  ])
    await test(e, w, t)
})().catch((e) => {
  console.log(e)
  process.exitCode = 1
})
