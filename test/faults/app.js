import { createChart } from '/index.js'
import { fixture, symbol, M } from './wire.js'
import { cases, run } from './suite.js'
const el = (id) => document.getElementById(id)
const set = (id, t) => {
  el(id).textContent = t
}
let index = 0,
  chart,
  controller,
  started,
  timer,
  report = {},
  detail = [],
  comparison
const choices = cases.map(([id, name], i) => {
  const b = document.createElement('button')
  b.className = 'choice'
  const num = document.createElement('span'),
    sign = document.createElement('i')
  num.textContent = String(i + 1).padStart(2, '0')
  b.append(num, name, sign)
  b.dataset.case = id
  b.onclick = () => {
    if (!controller) select(i)
  }
  el('choices').appendChild(b)
  const segment = document.createElement('i')
  segment.title = name
  el('steps').appendChild(segment)
  return { b, sign, segment }
})
function render() {
  let passed = 0
  choices.forEach(({ b, sign, segment }, i) => {
    const state = report[cases[i][0]]?.state || ''
    if (state === 'ok') passed++
    b.disabled = !!controller && index !== i
    b.className = 'choice ' + state
    b.setAttribute('aria-pressed', String(i === index))
    sign.textContent = { ok: '✓', fail: '✕', running: '●' }[state] || '○'
    segment.className = state
  })
  set('passed', passed + ' из ' + cases.length)
  el('start').hidden = el('all').hidden = !!controller
  el('stop').hidden = !controller
  el('speed').disabled = !!controller
  el('save').disabled = !!controller || Object.keys(report).length === 0
  for (const id of ['one', 'five', 'again'])
    el(id).disabled = !!controller || !el('plot').childElementCount
  el('plot').inert = !!controller
}
function state(kind, msg) {
  el('state').className = 'tag ' + kind
  set('state', msg)
}
function metric(period) {
  set('period', 'LAB/USD · ' + period + 'м')
  for (const [id, step] of [
    ['one', 1],
    ['five', 5],
  ])
    el(id).setAttribute('aria-pressed', String(period === step))
}
const labels = {
  connecting: 'Подключение',
  streaming: 'Снимок принят',
  reconnecting: 'Связь потеряна',
  invalid: 'Пакет отклонён',
}
const ui = {
  mount(c) {
    chart = c
  },
  status(s) {
    set('live', labels[s])
  },
  counters(s) {
    set('stats', s.connections + ' подкл. · ' + s.sent + ' пак.')
  },
  log(ms, note, kind) {
    detail.push({ ms, note, kind })
    const row = document.createElement('li'),
      t = document.createElement('time')
    t.textContent = (ms / 1000).toFixed(2) + ' с'
    row.className = kind
    row.append(t, note)
    el('log').prepend(row)
  },
  compare(t, a, b, ok) {
    comparison = [t, a, b, ok]
    set('point', t)
    set('oracle', a)
    set('actual', b)
    el('compare').className = ok ? '' : 'fail'
    metric(t.endsWith('5м') ? 5 : 1)
  },
}
function select(i, reset = true) {
  index = i
  const [id, name, desc, expect] = cases[index]
  set('title', name)
  set('desc', desc)
  set('expected', expect)
  set('start', id === 'cut' ? 'Запустить обрыв' : 'Запустить сценарий')
  state('', 'Готов')
  set('progress', '100 минут · UTC')
  set('live', 'Контрольная история')
  set('stats', '')
  el('log').replaceChildren()
  detail = []
  chart?.destroy()
  chart = null
  if (reset) {
    chart = createChart(el('plot'))
    chart.setSeries(symbol, fixture())
    ui.log(0, 'История загружена. Нажмите «' + el('start').textContent + '».')
  }
  ui.compare('10:39 · 1м', 'До запуска', 'До запуска', true)
  if (reset && report[id]?.detail) {
    const last = report[id]
    el('log').replaceChildren()
    detail = []
    for (const row of last.detail) ui.log(row.ms, row.note, row.kind)
    state(
      last.state,
      last.state === 'ok' ? 'Пройдено' : last.state === 'fail' ? 'Ошибка' : 'Остановлено',
    )
    set('live', 'Исходный график')
    set('stats', 'Последний запуск')
    if (last.comparison) {
      const [t, a, b, ok] = last.comparison
      ui.compare(t, a, b, ok)
      metric(1)
    }
  }
  render()
  const { b } = choices[index],
    list = el('choices')
  if (
    b.offsetLeft + b.offsetWidth > list.scrollLeft + list.clientWidth ||
    b.offsetLeft < list.scrollLeft
  )
    list.scrollLeft = b.offsetLeft - list.offsetLeft - 5
  if (
    b.offsetTop - list.offsetTop + b.offsetHeight > list.scrollTop + list.clientHeight ||
    b.offsetTop - list.offsetTop < list.scrollTop
  )
    list.scrollTop = b.offsetTop - list.offsetTop - 5
}
async function execute(all) {
  if (controller) return
  controller = new AbortController()
  const signal = controller.signal
  if (all) report = {}
  const queue = all ? cases.map((_, i) => i) : [index]
  const pace = +el('speed').value
  try {
    for (const i of queue) {
      if (signal.aborted) break
      const [id, name] = cases[i]
      report[id] = { state: 'running', name }
      select(i, false)
      state('running', 'Идёт проверка')
      started = performance.now()
      function count() {
        set(
          'progress',
          ((performance.now() - started) / 1000).toFixed(1) +
            ' с · ' +
            (i + 1) +
            ' / ' +
            cases.length,
        )
      }
      count()
      timer = setInterval(count, 200)
      try {
        const summary = await run(id, el('plot'), ui, signal, pace)
        state('ok', 'Пройдено')
        set('live', el('plot').childElementCount ? 'Снимок после теста' : 'Соединение закрыто')
        ui.log(summary.ms, 'Результат совпал с эталоном', 'ok')
        report[id] = { state: 'ok', name, ...summary, detail, comparison }
      } catch (error) {
        const note = signal.aborted ? 'Проверка остановлена' : error.message
        ui.log(Math.round(performance.now() - started), note, 'fail')
        state(signal.aborted ? '' : 'fail', signal.aborted ? 'Остановлено' : 'Ошибка')
        set('live', 'Остановлено')
        report[id] = { state: signal.aborted ? 'stopped' : 'fail', name, note, detail, comparison }
        break
      } finally {
        clearInterval(timer)
        count()
        render()
      }
    }
  } finally {
    controller = null
    render()
    if (all && cases.every(([id]) => report[id]?.state === 'ok'))
      state('ok', 'Все проверки пройдены')
  }
}
el('start').onclick = () => execute(false)
el('all').onclick = () => execute(true)
el('stop').onclick = () => controller?.abort()
el('again').onclick = () => {
  chart.setTimeframe(M)
  chart.live()
  metric(1)
}
el('one').onclick = () => {
  chart.setTimeframe(M)
  metric(1)
}
el('five').onclick = () => {
  chart.setTimeframe(5 * M)
  metric(5)
}
el('save').onclick = () => {
  const data = JSON.stringify(
    { date: new Date().toISOString(), source: 'Synthetic LAB/USD', cases: report },
    null,
    2,
  )
  const a = document.createElement('a')
  a.download = 's1-chart-checks.json'
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
}
addEventListener(
  'pagehide',
  () => {
    controller?.abort()
    chart?.destroy()
    clearInterval(timer)
  },
  { once: true },
)
select(0)
