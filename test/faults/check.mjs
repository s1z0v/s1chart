import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const report = {}
async function test(name) {
  const browser = await pw[name].launch()
  const page = await browser.newPage({
    viewport: name === 'chromium' ? { width: 1200, height: 740 } : { width: 390, height: 844 },
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto('http://127.0.0.1:8794/')
    const results = await page.evaluate(async () => {
      const { cases, run } = await import('/suite.js')
      const host = document.createElement('div')
      host.style.cssText = 'height:320px;width:95%;background:white'
      document.body.append(host)
      const out = []
      for (const [id] of cases) {
        let chart
        const events = [],
          ui = {
            log: (ms, note) => events.push(note),
            compare() {},
            status() {},
            counters() {},
            mount(c) {
              chart = c
            },
          }
        try {
          out.push({
            id,
            ...(await run(id, host, ui, new AbortController().signal, 25)),
            pass: true,
          })
        } catch (e) {
          out.push({ id, pass: false, error: e.message, events })
        } finally {
          chart?.destroy()
        }
      }
      return out
    })
    const failed = results.filter((r) => !r.pass)
    console.log(name, results.length, 'checks', failed, errors)
    report[name] = { version: browser.version(), results, errors }
    if (failed.length || errors.length) process.exitCode = 1
  } finally {
    await browser.close()
  }
}
await Promise.all(['chromium', 'firefox', 'webkit'].map(test))
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2))
