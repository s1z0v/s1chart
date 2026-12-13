// Same checks work with a third-party host. Only public methods are used.
export async function runChecks(createChart, readView) {
  let passed = 0
  const check = (ok, name) => {
    if (!ok) throw Error(name)
    passed++
  }
  const hosts = ['div', 'iframe'].map((tag) => {
    const node = document.createElement(tag)
    node.style.cssText = 'width:500px;height:250px;position:fixed;left:-10000px;top:0'
    document.body.append(node)
    return node
  })
  const bHost = hosts[1].contentDocument.body
  const created = []
  const m = 60000
  const row = (t, v, r = 0) => ({ time: t * m, open: 10, close: 10, high: v, low: 9, revision: r })
  const leaks = (node) =>
    [node, ...node.querySelectorAll('*')].some(
      (n) =>
        Object.keys(n).some((k) => Array.isArray(n[k]) || ArrayBuffer.isView(n[k])) ||
        [...n.attributes].some((a) => a.value.includes('1234.56789')),
    )
  const previous = new Set(Object.getOwnPropertyNames(window))
  try {
    const a = createChart(hosts[0])
    created.push(a)
    const b = createChart(bHost)
    created.push(b)
    a.setSeries('TEST/A')
    const bars = Array.from({ length: 60 }, (_, i) => row(i, 12)).filter((x) => x.time !== 12 * m)
    a.setHistory(bars)
    bars[11].high = 222
    b.setSeries('TEST/B', [row(11, 44)])
    a.setWindow(10 * m, 20 * m)
    await new Promise(requestAnimationFrame)
    check(
      a.inspect(11 * m).high === 12 && b.inspect(11 * m).high === 44,
      'input alias or instance leak',
    )
    check(a.inspect(12 * m) === null, 'empty minute')
    const frozen = readView(a, { from: 11 * m, to: 14 * m })
    check(
      frozen.candles.length === 2 &&
        frozen.candles.every((x) => [11 * m, 13 * m].includes(x.time)) &&
        frozen.gaps.length === 1 &&
        frozen.gaps[0].from === 12 * m &&
        frozen.gaps[0].to === 13 * m,
      'range or gap',
    )
    const v = JSON.stringify(a.viewport())
    check(
      a.push(row(11, 1234.56789, 1)) === 'replace' &&
        a.push(row(11, 1234.56789, 1)) === 'unchanged',
      'duplicate',
    )
    check(a.push(row(11, 12, 0)) === 'stale', 'stale')
    check(
      frozen.candles[0].high === 12 && readView(a).candles[1].high === 1234.56789,
      'snapshot drift',
    )
    check(
      a.push(row(59, 33, 1)) === 'replace' && JSON.stringify(a.viewport()) === v,
      'offscreen movement',
    )
    check(readView(a).candles.at(-1).time === 19 * m, 'offscreen exposure')
    let failed = false
    try {
      readView(a, { from: 0, to: 15 * m })
    } catch (e) {
      failed = e instanceof RangeError
    }
    check(failed, 'out of bounds')
    a.setTimeframe(5 * m)
    a.setWindow(5 * m, 30 * m)
    const five = readView(a).candles.find((b) => b.time === 10 * m)
    check(
      five.observed === 4 && five.expected === 5 && five.status === 'incomplete',
      'partial aggregate',
    )
    a.push(row(12, 2000, 1))
    check(a.inspect(10 * m).high === 2000 && a.inspect(10 * m).count === 5, 'late repair')
    check(b.inspect(11 * m).high === 44, 'cross-chart mutation')
    a.live()
    check(readView(a).candles.at(-1).status === 'unconfirmed', 'open bar')
    a.resize(360, 200)
    await new Promise(requestAnimationFrame)
    check(!leaks(hosts[0]) && !leaks(bHost), 'direct series property or marker in attributes')
    check(
      Object.getOwnPropertyNames(window).every((k) => previous.has(k)),
      'new window property',
    )
    a.destroy()
    a.destroy()
    b.destroy()
    b.destroy()
    check(!hosts[0].querySelector('canvas') && !bHost.querySelector('canvas'), 'canvas cleanup')
    try {
      a.viewport()
      failed = false
    } catch {
      failed = true
    }
    check(failed, 'use after destroy')
    return passed
  } finally {
    for (const c of created) c.destroy()
    for (const host of hosts) host.remove()
  }
}
