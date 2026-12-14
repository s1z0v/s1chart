import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const url = process.env.DEMO_URL || 'http://127.0.0.1:8792/'
const b = await chromium.launch()
try {
  const p = await b.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/(forecast|analog|worker|\/demo\/)/.test(r.url())) errors.push(r.url())
  })
  for (const name of ['basic', 'selected']) {
    await p.goto(new URL('/examples/' + name + '.html', url).href)
    await p.waitForSelector('#plot canvas', { timeout: 3500 })
    if (name === 'basic') assert.match(await p.innerText('output'), /101\.2/)
    else {
      await p.click('#xray')
      await p.waitForFunction(() => document.querySelector('output').value.includes('5 minutes'))
      await p.click('#level')
      assert.match(await p.innerText('output'), /^[1-9]\d* confirmed/)
    }
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(await p.locator('#plot canvas').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('PASS basic, selected, unmount')
} finally {
  await b.close()
}
