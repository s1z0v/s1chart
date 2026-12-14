import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const url = process.env.DEMO_URL || 'http://127.0.0.1:8792/demo/index.html'
const live = new URL(url).pathname === '/live'
async function check(engine, touch) {
  const browser = await pw[engine].launch()
  try {
    const p = await browser.newPage({
      hasTouch: touch,
      viewport: { width: touch ? 390 : 1130, height: 850 },
    })
    p.setDefaultTimeout(15000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.addInitScript(() => {
      // Observe only aggregate test metadata, without storing provider snapshots.
      window.calls = 0
      window.ended = 0
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          this.addEventListener('message', ({ data: { result: r } }) => {
            window.calls++
            const m = r.matches
            const visible = m
              .slice(0, 7)
              .flatMap((x) => x.path)
              .concat(r.stats?.band.flat() || [])
            const lo = Math.min(...visible),
              hi = Math.max(...visible)
            const rate = (s) => s && Number(((s.up * 100) / s.n).toFixed(1)) + '%'
            window.check = {
              reason: r.reason,
              step: window.step,
              cutoff: r.cutoff,
              n: m.length,
              stats: r.stats?.median,
              matchRate: rate(r.stats),
              baseRate: rate(r.baseline),
              base: r.baseline?.n,
              background: r.baseline?.median,
              valid: m.every(
                (a, i) =>
                  a.score >= 0.8 &&
                  a.time + 40 * window.step <= r.cutoff - 32 * window.step &&
                  m.slice(i + 1).every((b) => Math.abs(b.time - a.time) >= 40 * window.step),
              ),
              first: m[0]?.time,
              newestFirst: m.map((_, i) => i).sort((a, b) => m[b].time - m[a].time),
              points: m.slice(0, 7).map((a) => a.path.map((x) => (hi - x) / (hi - lo))),
            }
          })
        }
        postMessage(v, transfer) {
          window.step = v.snapshot.step
          super.postMessage(v, transfer)
        }
        terminate() {
          window.ended++
          super.terminate()
        }
      }
    })
    await p.goto(url + '#futures')
    const click = (id) => p.locator('#' + id)[touch ? 'tap' : 'click']()
    await p.waitForFunction(
      () =>
        window.check?.n > 0 ||
        (window.check?.cutoff > 0 &&
          window.check?.reason &&
          !window.check.reason.includes('Gap') &&
          location.pathname === '/live'),
      undefined,
      { timeout: 80000 },
    )
    const meta = await p.evaluate(() => window.check)
    console.log(engine, touch ? 'touch' : 'mouse', JSON.stringify({ ...meta, points: undefined, newestFirst: undefined }))
    if (meta.n) {
      assert.ok(meta.valid && meta.n <= 100 && meta.base > 0)
      assert.ok(await p.locator('#fan').isHidden())
      assert.match(await p.innerText('#rise-title'), /8 min later/)
      assert.equal(await p.innerText('#match-rate'), meta.matchRate)
      assert.equal(await p.innerText('#base-rate'), meta.baseRate)
      assert.equal(await p.locator('#past option').count(), meta.n)
      assert.deepEqual(
        await p.locator('#past option').evaluateAll((opts) => opts.map((o) => Number(o.value))),
        meta.newestFirst,
      )
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth === innerWidth))
      const checkAge = async () => {
        const labels = await p.evaluate(() => {
          const pick = document.querySelector('#past')
          const option = pick.selectedOptions[0]
          return {
            all: Array.from(pick.options, (o) => o.text),
            selected: option.text,
            utc: option.title,
            brief: document.querySelector('#match-date').textContent,
            stamp: document.querySelector('#cut').textContent,
            header: document.querySelector('#asof').textContent,
          }
        })
        for (const label of labels.all)
          assert.match(label, /^(just now|\d+ (minute|hour|day|week)s? ago) · \d+\.\d%$/)
        assert.match(labels.header, /^\d+ match(es)? · \d+m$/)
        assert.match(labels.brief, /^[A-Z][a-z]{2} [0-9]{1,2}$/)
        assert.ok(labels.utc.startsWith(labels.brief + ','))
        const summary = p.locator('#match-when summary')
        assert.doesNotMatch(
          await p.locator('#views').innerText(),
          /UTC|Query ends|Match starts|20[0-9]{2}-/,
        )
        await summary[touch ? 'tap' : 'click']()
        assert.match(await p.locator('#cut').innerText(), /UTC\nQuery ends .*UTC/)
        await summary[touch ? 'tap' : 'click']()
        assert.ok(labels.utc.endsWith(' UTC') && labels.stamp.includes(labels.utc))
      }
      await checkAge()
      if (meta.n > 1) {
        await p.selectOption('#past', '1')
        await checkAge()
        await p.selectOption('#past', '0')
      }
      await click('compare')
      assert.equal(await p.locator('#endpoint').innerText(), '')
      await click('reveal')
      assert.match(await p.locator('#endpoint').innerText(), /%/)
      await click('parallel')
      await p.locator('#paths summary')[touch ? 'tap' : 'click']()
      await p.waitForSelector('#fan:visible')
      if (meta.n > 1) {
        const fan = p.locator('#fan')
        await fan.scrollIntoViewIfNeeded()
        const rect = await fan.boundingBox()
        let best = 0,
          x,
          y
        for (const line of meta.points.slice(1))
          for (let j = 1; j < 8; j++) {
            const distance = Math.abs(line[j] - meta.points[0][j])
            if (distance > best) {
              best = distance
              x = rect.x + 58 + (j * (rect.width - 67)) / 8
              y = rect.y + 11 + (rect.height - 44) * line[j]
            }
          }
        if (touch) await p.touchscreen.tap(x, y)
        else await p.mouse.move(x, y)
        assert.notEqual(await p.locator('#past').evaluate((e) => e.selectedIndex), 0)
      }
      await click('source')
      assert.equal(await p.locator('#views').isVisible(), false)
      await click('back-source')
      await p.waitForSelector('#fan:visible')
      await checkAge()
    } else assert.ok(live && meta.reason)
    await p.locator('#chart canvas').focus()
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowLeft')
    await p.waitForFunction((t) => window.check.cutoff < t, meta.cutoff)
    assert.ok(await p.evaluate(() => window.check.valid))
    if (touch) await p.locator('#chart canvas').press('+')
    else await click('in')
    await click('edge')
    await p.locator('[data-min="5"]')[touch ? 'tap' : 'click']()
    await p.waitForFunction(
      () => window.check.step === 300000 && window.check.cutoff % 300000 === 0,
    )
    await p.locator('[data-min="1"]')[touch ? 'tap' : 'click']()
    await p.waitForFunction(
      () => window.check.step === 60000 && (window.check.n > 0 || !!window.check.reason),
    )
    console.log('restored', await p.evaluate(() => [window.check.n, window.check.reason]))
    const before = await p.evaluate(() => window.check.cutoff)
    await p.waitForFunction((t) => window.check.cutoff > t, before, {
      timeout: live ? 83000 : 18000,
    })
    const after = await p.evaluate(() => window.check)
    assert.ok(after.valid)
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(await p.evaluate(() => window.ended), 1)
    assert.equal(await p.locator('#chart canvas').count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS', engine, touch ? 'touch' : 'mouse', 'next cutoff', after.cutoff)
  } finally {
    await browser.close()
  }
}
if (live) await check('chromium', false)
else
  await Promise.all([
    check('chromium', false),
    check('chromium', true),
    check('webkit', true),
    check('firefox', false),
  ])
