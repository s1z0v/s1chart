import { createChart } from '/index.js'
import { fixture, candle, symbol, M, at } from './wire.js'

export const cases = [
  [
    'cut',
    'Обрыв и возврат',
    'Сервер обрывает соединение. За это время проходят три минуты. После подключения приходит полная история, за ней повтор последней свечи.',
    'Три пропуска восполнены. Новый бар один. Окно в прошлом не съехало.',
  ],
  [
    'duplicates',
    '25 одинаковых пакетов',
    'Одна и та же версия новой свечи приходит 25 раз подряд.',
    'Один новый бар, закрытие 105. Остальные минуты без изменений.',
  ],
  [
    'stale',
    'Старая версия',
    'Сначала v9 с ценой 104, затем v3 с ценой 9.',
    'Закрытие осталось 104. Ложного обвала нет.',
  ],
  [
    'ticks',
    'Тики не по порядку',
    'Секунды внутри одной минуты приходят в порядке 59, 10, 25, 28, 10. Последний пакет повторяется.',
    'O 98 · H 108 · L 93 · C 101. Важен момент сделки.',
  ],
  [
    'ties',
    'Одинаковое время',
    'Три цены за одну секунду. Порядковые номера 3, 1, 2, 3.',
    'O 92 · H 105 · L 92 · C 105. Номер события разрешил совпадение.',
  ],
  [
    'gap',
    'Четыре пропущенных бара',
    'После 10:39 приходит 10:44. Через паузу сервер досылает четыре пропущенные минуты вразнобой.',
    'Сначала реальный пробел и 1/5 на пятиминутке, затем 5/5.',
  ],
  [
    'repair',
    'Пересмотр максимума',
    'В уже закрытую минуту приходит цена 111. Исправление снижает её до 101.',
    'Пересчитаны старшая свеча и шкала. Прежняя вершина исчезла.',
  ],
  [
    'shuffled',
    'Перемешанная история',
    'Сервер присылает историю от новых баров к старым, с тремя версиями последнего.',
    '100 минут по порядку. Выбрана старшая версия с ценой 110.',
  ],
  [
    'burst',
    '1 000 пакетов подряд',
    'Сервер отправляет тысячу изменений одной свечи без пауз.',
    'Последняя версия сохранена, закрытие 105. Дополнительных свечей нет.',
  ],
  [
    'badJson',
    'Оборванный JSON',
    'Вместо сообщения приходит обрывок JSON.',
    'Некорректный пакет отклонён. История видна до восстановления.',
  ],
  [
    'badBar',
    'Ошибочная цена',
    'Максимум свечи меньше цены закрытия.',
    'Шкала и история не искажены. График запросил новое соединение.',
  ],
  [
    'badHistory',
    'Повреждённая история',
    'В новой истории одна строка допустима, другая смещена на 1 мс от границы.',
    'Весь пакет отклонён. Первую строку тоже не применили.',
  ],
  [
    'conflict',
    'Конфликт версии',
    'В одной и той же версии два разных закрытия одной свечи.',
    'Спорный пакет отклонён. Цена восстановлена из снимка.',
  ],
  [
    'alien',
    'Чужой инструмент',
    'В канал LAB/USD попадает обновление OTHER/USD.',
    'Данные не смешались. Повторная синхронизация вернула правильный ряд.',
  ],
  [
    'early',
    'Тик до истории',
    'После обрыва первый пакет нового соединения содержит обновление без снимка.',
    'Обновление отклонено. Данные приняты только после повторной синхронизации.',
  ],
  [
    'flap',
    'Три обрыва подряд',
    'Сервер разрывает каждое новое соединение до получения истории.',
    'Один активный канал после повторов. График восстановлен с исходным окном.',
  ],
  [
    'stop',
    'Удаление при повторе',
    'Удаляем график в паузе перед автоматическим переподключением.',
    'Таймер отменён, новых соединений нет, холст удалён.',
  ],
  [
    'unmount',
    'Удаление при запуске',
    'Удаляем временный график прямо из обработчика начала подключения.',
    'На сервере ноль соединений. После удаления не осталось холста.',
  ],
  [
    'silence',
    'Сервер замолчал · 25 с',
    'Соединение открыто, но сервер не отправляет данные. Ждём штатный тайм-аут без ускорения часов.',
    'До тайм-аута график показывает последние данные. Затем канал восстанавливается.',
  ],
]
const send = async (path, signal) => {
  const response = await fetch('/' + path, { method: 'POST', signal })
  if (!response.ok)
    throw Error('Сервер не принял команду ' + path.split('/').pop() + ' (' + response.status + ')')
  return response.json()
}
const check = (ok, reason) => {
  if (!ok) throw Error(reason)
}
const keys = ['time', 'open', 'high', 'low', 'close', 'count', 'slots']
function same(a, b) {
  return a === b || !!(a && b && keys.every((k) => a[k] === b[k]))
}
// Reference calculation: chronological scan, no chart algorithms involved.
function expected(rows, i, period) {
  const a = rows.slice(i, i + period).filter(Boolean)
  if (!a.length) return null
  return {
    time: at(i),
    open: a[0].open,
    high: Math.max(...a.map((b) => b.high)),
    low: Math.min(...a.map((b) => b.low)),
    close: a.at(-1).close,
    count: a.length,
    slots: period,
  }
}
const timeLabel = (n) => new Date(at(n)).toISOString().slice(11, 16)
const describe = (b) =>
  b
    ? [b.open, b.high, b.low, b.close].map((x) => x.toFixed(2)).join(' / ') +
      ' · ' +
      b.count +
      '/' +
      b.slots
    : 'Нет данных'
export async function run(id, host, ui, signal, pace = 550) {
  const start = performance.now(),
    elapsed = () => Math.round(performance.now() - start)
  const sleep = async (ms) => {
    signal.throwIfAborted()
    await new Promise((ok) => setTimeout(ok, ms))
    signal.throwIfAborted()
  }
  async function until(fn, ms, reason) {
    const end = performance.now() + ms
    while (!(await fn())) {
      check(performance.now() < end, reason)
      await sleep(20)
    }
  }
  const log = (note, kind = '') => ui.log(elapsed(), note, kind)
  const { id: token } = await send('start', signal)
  const command = async (op) => {
    const info = await send(token + '/' + op, signal)
    ui.counters(info)
    return info
  }
  const url = 'ws://' + location.host + '/' + token
  let chart,
    held = null,
    removed = false,
    streamCount = 0,
    retries = 0,
    invalid = 0,
    verified = 0
  const states = []
  const rows = fixture()
  function onStatus(s) {
    states.push(s)
    if (s === 'streaming') streamCount++
    if (s === 'reconnecting') retries++
    if (s === 'invalid') invalid++
    ui.status(s)
    log(
      {
        connecting: 'Открытие канала',
        streaming: 'Снимок принят',
        invalid: 'Пакет отклонён',
        reconnecting: 'Ожидание повтора',
      }[s],
      s,
    )
    if (s === 'connecting' && id === 'unmount') {
      chart.destroy()
      removed = true
    }
  }
  function verify(label, index = 99, period = 1) {
    for (let i = 0; i < 110; i += period) {
      const a = expected(rows, i, period),
        b = chart.inspect(at(i))
      if (!same(a, b)) {
        ui.compare(timeLabel(i), describe(a), describe(b), false)
        throw Error(
          label +
            ' · ' +
            timeLabel(i) +
            ' UTC · ожидали ' +
            describe(a) +
            ', получено ' +
            describe(b),
        )
      }
      verified++
    }
    if (held) {
      const v = chart.viewport()
      check(!v.follow && v.start === held.start && v.end === held.end, 'Сдвиг временного окна')
    }
    const k = index - (index % period)
    ui.compare(
      timeLabel(k) + ' · ' + period + 'м',
      describe(expected(rows, k, period)),
      describe(chart.inspect(at(k))),
      true,
    )
    log(label + ' · ' + 110 / period + ' интервалов сверено', 'ok')
  }
  async function batch(op, marker, change, description, index = 99) {
    log(description)
    await command(op)
    await until(
      () => chart.inspect(at(0))?.close === 100 + marker / 100,
      4500,
      'Не получена контрольная версия',
    )
    rows[0] = candle(0, 100 + marker / 100, marker)
    change()
    verify('Проверка после пакетов', index)
    await sleep(pace)
  }
  async function five(index) {
    chart.setTimeframe(5 * M)
    verify('Пятиминутные свечи', index, 5)
    await sleep(pace)
    chart.setTimeframe(M)
    verify('Возврат на минутный график', index)
  }
  async function waitRetry(n, timeout = 5500) {
    await until(() => retries === n, timeout, 'Ожидали переподключение №' + n)
    verify('Снимок сохранён при обрыве')
    await until(() => states.at(-1) === 'connecting', 5500, 'Клиент не начал новый запрос')
    await until(
      async () => {
        const s = await command('stats')
        return s.open && s.connections === 1 + n
      },
      3000,
      'Новое соединение не открыто',
    )
  }
  try {
    signal.throwIfAborted()
    chart = createChart(host, { onStatus })
    ui.mount(chart)
    chart.setSeries(symbol)
    chart.connect(url)
    if (id === 'unmount') {
      await sleep(800)
      const info = await command('stats')
      check(
        removed && !host.querySelector('canvas') && !info.open && info.connections === 0,
        'После destroy сервер получил соединение',
      )
      log('Сервер не получил ни одного подключения', 'ok')
      return { ms: elapsed(), verified: 1, ...info }
    }
    await until(() => streamCount === 1, 4000, 'Не пришла начальная история')
    verify('Начальная история')
    await command('stats')
    await sleep(pace)
    const change = (i, p, r) => () => {
      rows[i] = candle(i, p, r)
    }
    const noChange = () => {}
    const reconnect = [
      'cut',
      'flap',
      'silence',
      'stop',
      'early',
      'alien',
      'badBar',
      'badJson',
      'badHistory',
      'conflict',
    ].includes(id)
    if (reconnect) {
      chart.pan(-0.12)
      held = chart.viewport()
      check(!held.follow, 'Нельзя зафиксировать историю')
      log('Сдвиг в прошлое. Начало окна зафиксировано')
      await sleep(pace)
      if (id === 'stop') {
        await command('cut')
        await until(() => retries === 1, 2000, 'Не наступила пауза повтора')
        chart.destroy()
        removed = true
        await sleep(1100)
        const info = await command('stats')
        check(
          info.connections === 1 && !info.open && !host.querySelector('canvas'),
          'Остался таймер, сокет или холст',
        )
        log('Прошли два окна повтора, подключений нет', 'ok')
        return { ms: elapsed(), verified, ...info }
      }
      if (id === 'silence') {
        log('Сервер удерживает соединение без сообщений 25 секунд')
        await waitRetry(1, 31000)
        check(elapsed() >= 24800, 'Тайм-аут сработал раньше срока')
      } else if (['cut', 'flap', 'early'].includes(id)) {
        for (let n = 1; n <= (id === 'flap' ? 3 : 1); n++) {
          log('Сервер принудительно закрыл соединение №' + n)
          await command('cut')
          await waitRetry(n)
        }
        if (id === 'early') {
          await command('early')
          await waitRetry(2)
          check(invalid === 1, 'Тик пришёл до снимка и не был отклонён')
        }
      } else {
        log('Отправка ошибочного пакета')
        await command(id)
        await waitRetry(1)
        check(invalid === 1, 'Клиент не сообщил о неверном пакете')
      }
      await batch(
        'replay',
        2,
        () => {
          for (let i = 100; i < 103; i++) rows[i] = candle(i)
          rows[103] = candle(103, 104, 1)
        },
        'Возвращаем 3 пропущенных бара, новую свечу и дубль',
        103,
      )
      check(streamCount === 2, 'Нет подтверждения повторного снимка')
      await five(103)
    } else {
      switch (id) {
        case 'duplicates':
          await batch(id, 1, change(100, 105, 1), 'Передаём 25 копий одной свечи', 100)
          break
        case 'stale':
          await batch(id, 1, change(99, 104, 9), 'Версия 9, затем запоздавшая 3')
          break
        case 'ticks':
        case 'ties':
          await batch(
            id,
            1,
            () => {
              const [open, high, low, close] =
                id === 'ticks' ? [98, 108, 93, 101] : [92, 105, 92, 105]
              rows[100] = { time: at(100), open, high, low, close }
            },
            'Передаём перемешанные сделки',
            100,
          )
          break
        case 'gap':
          await batch(id, 1, change(104, 103, 0), 'Пропускаем четыре минуты', 101)
          await five(100)
          await sleep(pace)
          await batch(
            'fill',
            2,
            () => {
              for (let i = 100; i < 104; i++) rows[i] = candle(i)
            },
            'Получаем минуты в порядке 42, 40, 43, 41',
            101,
          )
          break
        case 'repair':
          await batch('revise', 1, change(87, 111, 1), 'Новый максимум в 10:27 UTC', 87)
          await five(87)
          await batch('repair', 2, change(87, 101, 2), 'Отмена выброса в 10:27 UTC', 87)
          break
        case 'burst':
          await batch(id, 1, change(99, 105, 1000), 'Передаём 1 000 версий последовательно')
          break
        case 'shuffled':
          await batch(id, 1, change(99, 110, 3), 'Снимок в обратном порядке с повторами')
          break
        default:
          throw Error('Неизвестная проверка')
      }
      const where = id === 'repair' ? 87 : rows.length - 1
      await five(where)
      check(retries === 0 && invalid === 0, 'Лишнее переподключение')
    }
    const info = await command('stats')
    check(info.open && info.connections === 1 + retries, 'Неожиданное число подключений')
    chart.disconnect()
    return { ms: elapsed(), verified, ...info }
  } finally {
    if (!removed) chart?.disconnect()
    await send(token + '/end').catch(() => {})
  }
}
