# S1 Chart

A small financial chart for a container with a defined height. Native ES modules, Canvas 2D, pointer input and zero chart runtime dependencies. No build step.

The [December 13 hackathon snapshot](https://github.com/s1z0v/s1chart/tree/c4e821b5497aaaa024f4cfc277449e4a0a91a904) is preserved. The main branch includes subsequent production updates.

## Try it locally

Node 22 or later. Run `npm ci`, `npm test` and `npm start`. Open [BTC/USDT](http://127.0.0.1:8792/) or [the offline simulation](http://127.0.0.1:8792/demo/index.html). The demo server binds only to loopback. Its only development dependency is ws for the WebSocket server and the optional provider bridge.

The home page reads public Binance Spot candles directly in the browser, using HTTPS for history and a WebSocket for updates. No API key is needed. It loads up to 3,000 minutes initially and up to 20,000 for pattern search. If the source is unavailable, the alternate BTC/USD link switches markets explicitly. The simulator uses the local /feed socket and no external data. Switching between 1m, 5m and 15m in the demo keeps approximately the same candle count and preserves the historical center where possible. Go live returns to the latest bars.

[BTC/USD](http://127.0.0.1:8792/live) requires a server-side TWELVE_DATA_KEY supplied by the host or a private pipe into `node demo/server.js --stdin-key`. Do not put a key in a page, a URL, a repository or an argument. The synthetic feed works without credentials. Never deploy this local test server unchanged.

## Independent charts

Open [Multi-chart](http://127.0.0.1:8792/examples/multi-chart.html) from the footer or More tools on a phone. Two charts start side by side on desktop and stack on phones. Add up to four. Each uses the public createChart API and a separate simulated WebSocket at /feed/A through /feed/D. No provider key or subscription is needed. Each stream sends 2,400 one-minute bars, then updates once per second. One simulated minute lasts ten seconds.

Pan or zoom A, change its timeframe and destroy it. Watch B keep receiving prices. Recreate A, or pause one feed and resume from a fresh snapshot. Destroy all releases every chart and connection. The page retains only the controls needed to recreate them. Run `node test/multi-chart.mjs` with the server and Playwright available.

## Choose tools

[Minimal example](http://127.0.0.1:8792/examples/basic.html) uses local data and no extensions. [Two tools](http://127.0.0.1:8792/examples/selected.html) wires X-Ray and Level Story directly to the public API. Both work on any static HTTP server with the library files.

In demo/index.html, set the entry script attribute to `data-extensions=""` for navigation alone or `data-extensions="xray level"` to add just those tools. The full list is `xray level draw dejavu futures kronos agent`. Disabled tools also ignore direct links. Explore, X-Ray, Kronos, Patterns (Pattern Search) and Level Story open directly from the dock. The question mark opens the chart tool guide. Copy view sits next to Go live. On phones the More tools menu groups Pattern Search, Level Story and Copy view without leaving the current chart. Hover over the information icon or activate it by touch or keyboard. Escape closes the explanation first. History search and model controls load on first use. Déjà Vu and Futures share one worker and selection. Leaving both stops the worker and clock. Closing Kronos cancels its request. The chart and WebSocket stay mounted.

## Explore the demo

Hover or focus a dock icon for a hint. The question mark opens the tool guide. Tools hides the dock, the corner icon enters full screen and the sliders open the navigation lab. On small screens the dock sits below the plot. Only the selected tool opens an inspector. Use Escape or its close button to return.

### Optional Agent JSON

Use Copy view next to Go live to copy visible candles as JSON without leaving the active tool. On phones open More tools, then Copy view. The adjacent arrow opens [Copy options](http://127.0.0.1:8792/#agent) for Save JSON and Select range. Select range, then tap a candle or drag in either direction to freeze a selection at release. Copy selection and Save JSON use the frozen candles. The toolbar always copies the visible view. Clear removes the selection. Esc cancels. There is no automatic upload. A host can import the optional module separately.

```js
import { readView } from './demo/agent.js'
const view = readView(chart)
const { from } = view.range
const firstSlot = readView(chart, { from, to: from + view.periodMs })
```

The typed snapshot contains at most 5,000 visible slots, with whole candles at the edges. UTC milliseconds use an inclusive start and an exclusive end. Interior holes are reported separately. Each OHLC entry carries observed and expected counts. Closed means the interval has ended according to the chart, and later corrections can still change it. Unconfirmed marks an unfinished interval. Incomplete marks a past interval with missing observations. The output contains no underlying minute rows when viewing aggregates.

[Public integration fixture](http://127.0.0.1:8792/examples/harness.html) exercises the exported API in a document and iframe. Run `node test/agent.mjs` with the demo running and Playwright available.

### Optional Kronos overlay

Kronos is separate from the chart package. It needs a local [Kronos checkout](https://github.com/shiyu-coder/Kronos), its Python environment and cached [Kronos-base](https://huggingface.co/NeoQuasar/Kronos-base) and [Tokenizer-base](https://huggingface.co/NeoQuasar/Kronos-Tokenizer-base) weights. Export KRONOS_ROOT as the path to that checkout. Run `"$KRONOS_ROOT/.venv/bin/python" -B demo/kronos.py` alongside the demo server. Use the same MARKET_CHART_PORT in both terminals if overriding the port. The adapter listens on 127.0.0.1 port 8798, uses CPU and does not download models. The other tools work independently.

The Node handler forwards requests to a serial loopback worker. It shares identical in-flight requests and keeps up to 48 successful results in memory keyed by a SHA-256 digest of the request body. A different window during inference or within one second of a new job receives HTTP 429. Restart the demo server to clear the response cache when changing models.

The worker runs on one CPU thread. Within one prediction, it shares the common prefix across scenarios and reuses attention keys and values for each new step. The cache is released after the batch. This optimization uses internals of [the tested Kronos revision](https://github.com/shiyu-coder/Kronos/tree/67b630e67f6a18c9e9be918d9b4337c960db1e9a). Set `KRONOS_KV_CACHE=0` for the original decoder. Run `"$KRONOS_ROOT/.venv/bin/python" -B test/kronos.py` to compare both paths on synthetic data with local weights.

For a private server behind an HTTPS reverse proxy, set `S1_CHART_ORIGIN` in both processes to the exact external origin, for example `https://chart.example`. Preserve Host, Origin and WebSocket upgrades. Keep both listeners on loopback and apply access controls, connection limits and timeouts at the proxy. Allow at least 45 seconds for inference. With a browser connect-src policy, include the site, its WSS endpoint, `https://data-api.binance.vision/api/v3/klines` and `wss://data-stream.binance.vision/ws/btcusdt@kline_1m`. Model files and hosting configuration are separate from this repository.

[Live forecast](http://127.0.0.1:8792/#kronos) submits 128 consecutive closed OHLC bars to the demo server via same-origin POST `/forecast`. The feed lacks volume and turnover, so those two channels are zero. The dashed curve is the pointwise median of 24 generated close paths, 12 steps each. Expand to see their P10 to P90 band. Line weight counts endpoints within 0.05% of the starting price around each ending. Sample frequencies describe the model only. Track live prices freezes the forecast and compares matching closes as they arrive. If a candle closes while Kronos is calculating, the result stays anchored to the original cutoff and shows the observed closes. Choose Refresh forecast to recalculate from the latest closed candles.

[Test on history](http://127.0.0.1:8792/#replay) withholds the next 12 closed candles from the request and overlays the observed bars. A gap moves replay to an earlier complete window. The short date identifies the cutoff. Hover over the status line for the exact time in UTC. Live forecast waits for contiguous input. Mean absolute error compares the model median and an unchanged last close over the same timestamps. A single replay cannot establish accuracy. The simulator uses synthetic prices. Use the same fragments on /live for BTC/USD.

## Compact module and history import

Use `index.js` directly or import `createChart` from `./dist/s1-chart.min.js` as a standalone ES module. Package consumers can use `s1-chart/compact`. Both entry points expose the same API. No compilation step is needed to run either one. To regenerate the optional file from the root, run `npx --yes esbuild@0.28.2 index.js --bundle --minify --format=esm --outfile=dist/s1-chart.min.js`. This tool is only used when preparing the compact distribution.

```js
import { createChart } from './dist/s1-chart.min.js'
const chart = createChart(document.querySelector('#plot'))
const bars = [{time: 60, open: 12, high: 13, low: 11, close: 12}]
chart.setSeries('TEST/USD', bars, {timeUnit: 's'})
chart.setHistory(bars, {timeUnit: 's'})
chart.push({...bars[0], time: 60000, high: 14, close: 13, revision: 1})
```

The option belongs to a single import. Use integer Unix seconds with `'s'` or UTC milliseconds with `'ms'` (default). No magnitude heuristic is used. Live updates, inspection, windows, timeframes and stream snapshots always use milliseconds. Every row, including evicted history, is validated before replacing the series. Conversion happens while copying into the model.

## Embed

Serve index.js and src/ together. The host owns the dimensions. A new instance owns only its own canvas.

```html
<div id="price" style="height:360px"></div>
<script type="module">
  import { createChart } from './index.js'
  const chart = createChart(document.querySelector('#price'), { baseMs: 60000 })
  chart.setSeries('EUR/USD')
  const first = {time:0, open:1.03, high:1.08, low:1.02, close:1.07, revision:1}
  chart.setHistory([first])
  chart.push({...first, high:1.10, close:1.09, revision:2})
  chart.push(first) // stale, ignored. Use source revisions, never arrival order.
  chart.push({ time:61000, price:1.09 })
  chart.push({ time:65000, price:1.12 })
  chart.resize()
  // On unmount call chart.destroy()
</script>
```

Use index.d.ts for the full contract. setSeries disconnects a previous stream and resets the camera. setHistory replaces the snapshot atomically and retains the current viewport when possible. setTimeframe accepts positive whole multiples of baseMs, aligned to the Unix epoch. inspect returns a copy for a UTC millisecond instant, or null on a gap. count and slots report observed versus possible base intervals, without inferring why an interval is empty.

pan takes a fraction of the viewport and zoom takes a span multiplier plus a fractional pivot. live follows the newest bar. resize(width,height) changes CSS pixels, resize() returns to the container. Use pointer drag or arrow keys to pan and the wheel, two-finger pinch or +/- keys to zoom. Double-click an axis or press End to return to the live edge. destroy is idempotent. It cancels pending frames, stops the attached stream, aborts input listeners, disconnects the observer and removes the canvas. Consumers own any callbacks and external subscriptions they create themselves.

## Data contract

- A bar begins at an aligned integer timestamp in UTC milliseconds. Its interval is half open. A complete OHLC update supersedes a previous one with a strictly higher integer revision. Omitted revisions default to zero. The maximum revision wins for each timestamp in history. Contradictory values at that winning revision reject the entire snapshot.
- Ticks require immutable price observations. Ordering uses time and then source sequence. If two prices have the same timestamp, provide different sequence numbers. A conflicting endpoint returns conflict. The core retains only endpoints and extremes, so it cannot identify every conflicting internal tick or reconstruct a correction to one. Send a replacement OHLC bar for that.
- Once a bucket has an authoritative snapshot, raw ticks for that bucket return snapshot. Continue that bucket with full, increasing revisions, or start the tick series at the next boundary. The provider adapter sends full revisions. Stale versions and exact duplicate updates do not redraw. Missing periods stay empty. The oldest bars are evicted beyond capacity, which defaults to 100,000.
- connect(url) expects a text WebSocket with the selected symbol and the following JSON frames. Each new connection starts with an authoritative replacement snapshot, including backfill. The transport retries with bounded backoff and a 25 second silence timeout. A history frame needs a JSON array of bars. An explicit empty array clears the chart. Malformed snapshots leave the last valid history intact. On error or silence, the client detaches the old handlers and schedules a fresh connection without waiting for the peer to close. Delays start at 500 ms, double to 10 seconds and reset on a valid snapshot. disconnect stops retries. For other protocols, call setHistory and push from your own adapter.

```json
{"type":"history","symbol":"TEST/USD","bars":[{"time":0,"open":8,"high":9,"low":7,"close":9}]}
{"type":"update","symbol":"TEST/USD","value":{"time":60000,"price":10,"sequence":1}}
```

## Choices and boundaries

src/series.js orders and retains observations, src/scale.js maps time and price and groups dense visible marks. Both run without window or document. src/render.js consumes projected data, src/input.js translates browser gestures and src/socket.js owns transport. index.js owns the lifetime. The plot uses a continuous UTC axis. It deliberately leaves empty time in view instead of assuming an exchange calendar. Grouping is visual only. Inspection looks up the true bar for the pointer time.

Series arrays are module-local to each instance and are not attached to the page or window. A client that receives prices can still inspect network traffic and memory. Isolation limits accidental exposure. Historical corrections use a sorted array, so insertion can be linear. The first visit to a timeframe scans the retained bars. The two most recently used derived periods are kept current, trading bounded memory and up to two bucket repairs per change for quick switches. Replacing history clears the cache. The demo bridge accepts [Twelve Data prices](https://twelvedata.com/docs/websocket/websocket-getting-started) and [UTC history](https://support.twelvedata.com/en/articles/5745849-timezones). It does not reconstruct unobserved trades. Within a second the provider may not supply ordering. The bridge uses arrival order for ties and leaves closed-minute corrections to a fresh snapshot.

## Tests

The browser checks below use a separate Playwright installation. Set PLAYWRIGHT_PATH to its module directory if needed. These two scripts use ephemeral loopback servers and accept an optional output path.

- `node test/soak.mjs soak.json` cycles through 20 forced disconnections and 20 symbol switches. Adjust ROUNDS for a longer run (about three seconds per round). It checks the symbol, prices, resource cleanup and enumerable property names, and records post-GC heap and DOM counters. A finite sample cannot guarantee leak freedom.
- `node test/smoothness.mjs frames.json` uses installed Chrome at DPR 2. It replays a synthetic single-pointer drag over 100,000 intervals and two visible corrections per run. Each of eight PLB profiles gets three runs with 12 warmup frames and 96 measured frames. It checks the release image and model. The output separates JS time from animation frame timestamp spacing. Neither measures physical display latency.


Run `npm test` for the portable engine. To run browser fixtures, provide Playwright and Chromium in a test environment, then run `node test/browser.mjs`. PLAYWRIGHT_PATH can point at an external Playwright installation. The fixture uses its own ephemeral loopback server and does not require provider access. Run `tsc --strict --noEmit --target es2022 --module nodenext test/usage.ts` with TypeScript available. Browser fixtures exercise an iframe, pointer and touch input, recovery from a real socket close and cleanup counters. Emulation is not a physical-device measurement.

### Reproduce transport failures locally

After `npm ci`, run `node test/faults/server.mjs` and open [the fault lab](http://127.0.0.1:8794/). Pick a case or run the whole sequence with **Прогнать всё**. Keep the tab in the foreground. The fast option shortens presentation pauses only. The silent connection still takes 25 seconds to time out. Click a completed case to inspect its previous log alongside the initial fixture. Use the download button to save a JSON trace.

The server binds to loopback. Each scenario gets its own token, synthetic LAB/USD history, and real WebSocket. No provider account or live bridge is involved. The server terminates sockets, withholds messages, replays history, reorders updates, and sends duplicates or malformed frames. Reconnection assumes a new full snapshot from the server. Missing prices stay unknown until supplied. The first candle acts as an ordered end-of-batch marker. A separate chronological calculation checks the public inspection API at every minute in the fixture and on five-minute aggregates. Recovery checks also compare both boundaries of the pinned viewport. The teardown cases count connections and inspect the host after destruction.

With that server running, use `node test/faults/check.mjs report.json` in a second shell for Chromium, Firefox and WebKit. Install those Playwright browsers in the test environment. A nonzero exit indicates a failed case or a page exception. The report records socket counters just before cleanup. The checks cover the client contract and the simulated server. They do not establish how an upstream provider fills gaps or how a physical mobile network behaves.

## Candle X-Ray

Open the [5-minute example](http://127.0.0.1:8792/#xray). Select a candle on 5m or 15m to see its available 1m bars in the inspector. Hover or tap a child to read its OHLC. The blue band tracks the selected UTC interval. Tap the same interval, press Escape or use the close button to clear it. The selected time remains fixed as the feed advances. Selection leaves the camera and resolution unchanged.

```js
const chart = createChart(host, {
  baseMs: 60_000,
  onSelect(detail) {
    if (!detail) return closePanel()
    showPanel(detail.bars, detail.parent, detail.order)
  }
})
chart.setSeries(symbol, minutes)
chart.setTimeframe(300_000)
chart.select(utcMilliseconds)
const current = chart.xray(utcMilliseconds)
chart.select(null)
```

The host supplies the panel functions. The demo provides an example with a small second canvas. The onSelect option enables pointer selection. A drag of six CSS pixels, cancellation or a second pointer disarms the tap. Selection changes are batched at the next frame. xray returns a synchronous copy, or null at base resolution or on an empty interval. The bars array contains only observed periods, in ascending time order. Place each child at (time - parent.time) / baseMs. Missing periods must remain empty. highTime and lowTime are the opening UTC times of the first base bars with the observed extremes. They are not trade timestamps. The order field is high-first, low-first, same-bucket or incomplete. Only the first two give a relative order. Data can still change in the current bar. Revisions and replacement snapshots refresh the selection. Changing series or period clears it.

[Timeframe position feedback](https://www.reddit.com/r/TradingView/comments/1o8h8p5/) and [Bar Magnifier](https://www.tradingview.com/script/xLVcx7n0-Bar-Magnifier/) informed the interaction. We wanted to answer which extreme came first without a timeframe round trip. The API never invents a sub-minute path.

## Rendering decisions

- Strictly increasing history uses a linear validation pass and copies only retained entries into the new array. An invalid discarded entry still rejects the entire snapshot. Other inputs use revision resolution and sorting.
- Offscreen events update the model. The camera, eviction boundary and selected period are checked before scheduling paint. A detached canvas retains the static history. This costs one extra backing store per chart. A cursor move reuses it. A visible tail revision checks the scale again. A stable scale with separate candles allows repainting the last candle over the cached layer. Dense bins or scale changes require rebuilding the layer.
- At 32,768 visible bars, the renderer can reuse 64-row extrema. A summary can replace a run of bars only when all their timestamps are consecutive and their centers occupy one screen bin. Inspection always reads the original model. Changes invalidate affected summaries. Inserts and capacity evictions invalidate the index.
- Run `node test/selection.mjs` with Playwright and all three engines installed. It checks selection, gestures, corrections, viewport preservation, hidden updates, device scale, teardown, and compares cached output to forced redraws in the same browser.

## Level Story

Open [Level Story](http://127.0.0.1:8792/#level). Drag the horizontal line or tap a price. Pick any marker or timestamp to emphasize its candle and show the close and confirmation time. Open X-Ray on the reaction. On a 1m chart this inspects the containing 5m candle without moving the camera, changing the timeframe or clearing the level. Exit returns to normal chart gestures.

The demo uses a band of ±0.01% with a $0.01 minimum. The portable call `chart.levelStory(price, tolerance)` accepts an absolute tolerance. It looks at the visible range with a short lead-in. A reaction requires a previous close outside the band and a subsequent confirming close. We skip missing or partially populated triplets and conservatively treat the last interval as open. The confirmation time is the end of the next interval. The confirming candle is consumed once.

| Mark | Meaning |
|---|---|
| Green circle | Contact followed by a return to the original side |
| Blue upward triangle | Two consecutive closes above after a close below |
| Red downward triangle | Two consecutive closes below after a close above |
| Amber diamond | An excursion past the opposite boundary that closes back on the original side by the confirmation candle |
| Violet square | First held touch on the new side within eight bars of a confirmed break |

Retests take precedence over wick rejections at the same level. Closely spaced markers are thinned on the line. The scrollable strip and counts retain all classified reactions. This is a descriptive rule. Revised history can change a label.

## Draw to Search

Choose Pattern Search, then [Draw shape](http://127.0.0.1:8792/#draw). Sketch left to right. The demo counts distinct patterns across the loaded closed history up to the current right edge. The default filter is 80% shape similarity. Newest first shows three recent episodes at a time. Best match first sorts by score. Next and Previous page through matches. View opens a specific episode. A dashed line shows the sketch. The solid path and colored tail show actual closes. The return uses the eighth close after the last matched close, so 8 bars cover 40 minutes on 5m. High and Low use candle extremes over those eight bars relative to that same starting close. Incomplete paths have no full return. Back to chart restores the previous window and follow mode. Escape cancels a gesture, exits a comparison or leaves the tool.

`chart.search(points, length)` expects ascending x positions with y increasing toward higher prices. The demo flips screen y, ignores backtracking, and bounds the sampled length to 6 through 48 intervals according to the width of the stroke. The core accepts 5 through 64 samples. Linear interpolation at uniform x avoids weighting slow pen movements. Each candidate is aligned to the same number of observations, with its own minimum at zero and maximum at one. The distance is the square root of 75% mean squared vertical difference plus 25% mean squared first-difference error. The displayed similarity is one minus distance, floored at zero. It has no probabilistic meaning.

Flat candidates, unfinished tails, missing intervals and incomplete aggregates are excluded. The compact public search API greedily chooses at most three non-overlapping matches. Ties favor earlier observations. Only the matching window enters the score. A gap stops the continuation. A linear score buffer is released after each query. For browsing, the demo uses the same shape distance in an on-demand worker. Overlap resolution favors stronger matches before sorting by recency, with newer starts winning exact ties. The worker returns just scores and times, then terminates. Only three segments are read back for the current page. New candles leave the page stable and enable Refresh. The card values refresh on corrections. If a visible pattern changes shape, the search is repeated. The match score never depends on what followed. The UI uses `chart.coordinates()` after paint, `chart.setWindow(start, end, follow)` for comparisons and the optional onDataChange hook for offscreen updates that would otherwise skip paint.

Reference workflows include [break and retest annotations](https://www.tradingview.com/script/Xeeko6TV-Support-Resistance-with-Breaks-and-Retests/), [SketchQuery](https://github.com/uwgraphics/SketchQuery) and [Ghost Pattern Finder](https://www.tradingview.com/script/IB0s1eHZ-Ghost-Pattern-Finder/). All analysis and drawing code here is original. With the local demo running, use `node test/tools.mjs` to exercise both tools in three browser engines including touch emulation, Escape, reset and teardown.

## Navigation lab

Open [the default profile](http://127.0.0.1:8792/#navigation) or [enable all three options](http://127.0.0.1:8792/#navigation-111). Each digit is an independent flag in P, L, B order. Switches operate on the current chart. They do not replace the series, viewport or selected candle.

- **P** enables bounded horizontal pointer extrapolation. The last three real samples, including coalesced events where available, must agree on direction and speed. The screen shift is limited to 8 CSS pixels and a horizon of 9 ms. Stale input is ignored. A one-shot reset clears the temporary offset during a pause. Release, cancellation, capture loss, a second contact, blur, visibility changes and mode changes cancel the correction. It never modifies prices, timestamps, inspection or camera state. The demo displays the current and peak offsets.
- **L** reuses the history canvas when possible. Turning it off forces a fresh projection and redraw through the same path with identical axis labels.
- **B** allows block summaries from 32,768 visible bars. The cache is cleared on switching. Small demo feeds stay on the direct path. The large-range test exercises this flag.

```js
const chart = createChart(host, { predictiveNavigation: false, reuseHistory: true, blockCache: true })
chart.setPerformance({ predictiveNavigation: true })
const options = chart.performanceOptions()
chart.cancelGesture() // when the host changes tools
chart.resetPerformance() // 011
```

Run `node test/profiles.mjs` with Playwright to check all eight profiles in Chromium, Firefox and WebKit. It checks pixel equality after release, camera and selection invariants, cursor layer reuse, correction invalidation and gesture cleanup. The optional correction can overshoot on reversals. A model of position error in CSS pixels is not a measurement of display latency.

## Market Déjà Vu and Parallel Futures

Choose Pattern Search, then [Similar moves](http://127.0.0.1:8792/#dejavu) or [What followed](http://127.0.0.1:8792/#futures) after starting the supplied demo server. Use the same fragment on /live for BTC/USD. MARKET_CHART_PORT overrides the default port. The compact card updates on the next bar, timeframe change, history replacement or correction. The right edge of a historical viewport is an upper bound on the query. The newest available bar stays provisional until a later bar arrives.

Similar moves (Market Déjà Vu) aligns two normalized 32-close shapes. Show next 8 candles extends the historical shape using its original normalization. What followed (Parallel Futures) compares the percentage of higher closes eight candles later for matches and ordinary periods, with counts and median changes in the details. Explore price paths rebases each continuation to zero at its last matched close. The scale covers up to seven paths plus the selected path and the pointwise 10th to 90th percentiles over the full sample. Hover or tap a path, or use the match selector. The dropdown lists the newest match first and preserves the selection across updates while that match remains available. The selected row and the dropdown show elapsed time since the first matched bar in whole minutes, hours, days or weeks. Live mode uses the wall clock and refreshes every minute. The accelerated simulation uses the query cutoff as its clock. The legend shows a single short date such as Oct 22. Expand it to see both exact UTC timestamps. Axis and cursor labels also use UTC. View chart opens the actual 40 bars. Back restores the saved camera, resuming follow if it was active. The unfiltered reference uses consecutive disjoint 40-bar windows from the oldest available history before the query, restarting after a gap. It can contain selected matches and serves as descriptive context.

The same distance as Draw to Search weights normalized level error at 75% and first differences at 25%. Similarity equals one minus the square root of the weighted mean squared errors. We chose a fixed 0.80 minimum to discard weak visual matches. It has no probabilistic calibration. The algorithm ranks on the first 32 closes only, resolves ties by earliest start and greedily reserves all 40 bars per match, capped at 100. All observations must be available before the query begins. A gap, incomplete aggregate, flat query or zero denominator cannot produce a fabricated path. Historical similarity does not predict an outcome.

The chart exposes analysisAnchor() for cheap invalidation and closedHistory() for a transferable copy of alternating UTC times and closes, with NaN for incomplete aggregates. The demo waits 90 ms after viewport changes, then passes that copy to a module Worker. The received snapshot is isolated from the chart. Old replies are discarded. Closing the history tools or leaving the page terminates the worker. Run node test/analogs.mjs with Playwright available and the demo running. DEMO_URL can point the test at the loopback simulation or /live.

The Twelve Data server shares an in-memory minute archive across subscribers. With S1_CHART_ORIGIN set, it stops at 20,000 minutes. By default it runs locally. It requests up to 5,000 bars first, fills toward 20,000 in the background and continues toward 100,000 if reported credits permit. Reconnects reuse the cache and refresh the recent tail when needed. Clients still receive a snapshot. The cache is lost on process exit. The BTC/USD adapter validates positive decimal prices and UTC timestamps, retains a bounded tail across reconnects and groups closed minute and gap repairs into shared REST reads. It looks back up to 120 minutes, with three retries per outstanding slot after 6, 18 and 40 seconds. Late ticks update extrema immediately. Open and close use event time. Repeated prices at an identical timestamp are idempotent. Different prices at the same timestamp have no reliable order. For a tied endpoint, the adapter uses the closest unambiguous observation, then a snapshot value or the observed low as a provisional fallback. A later closed snapshot must cover observed extrema to replace provisional OHLC. The adapter cannot prove the ordering of corrections when the source lacks revisions. An exact replay emits no new revision. If valid quotes arrive with repeated timestamps and unchanged OHLC, the adapter can resend the current revision after ten seconds of transport silence. Receipt time is used only for connection health. The chart skips repainting and a silent upstream still times out. All open BTC/USD panels on a demo server share one subscription and one reconciliation queue. Each new panel gets the current snapshot. The final disconnect releases the upstream socket. A permanent gap remains visible. A real-time stream cannot reconstruct every trade inside the first partial minute.


## Additional checks

- Run `node test/stress.mjs` to compare grouped OHLC and scales with and without cached blocks at 100k and one million synthetic candles. Each size receives 100k revisions and an eviction.
- With Playwright installed, use `HZ=120 node test/smoothness.mjs frames120.json` to measure Firefox with a software frame-rate setting. These are animation callbacks, independent of physical display latency.
- With the demo running, run `node test/examples.mjs`, `node test/tools.mjs`, `node test/analogs.mjs` and `node test/extensions.mjs`. Set DEMO_URL to the full simulator URL ending in /demo/index.html for another port. Run `node test/spot.mjs` to test the home page with intercepted Binance history, reconnects and an unavailable provider. The extension check stubs the model request for cancellation and requires no model or provider credentials.
