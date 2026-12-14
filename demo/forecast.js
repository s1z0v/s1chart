import { request } from 'node:http'
import { createHash } from 'node:crypto'
// One serial CPU worker per demo. Only successful replies enter the bounded cache.
export function createForecast(forecastOrigin, port = 8798) {
  const cache = new Map()
  let pending,
    nextAllowed = 0
  function infer(body) {
    return new Promise((resolve) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          method: 'POST',
          path: '/forecast',
          agent: false,
          headers: {
            origin: forecastOrigin,
            'content-type': 'application/json',
            'content-length': body.length,
          },
        },
        (r) => {
          const pieces = []
          let size = 0
          r.on('data', (part) => {
            size += part.length
            if (size > 32768) r.destroy()
            else pieces.push(part)
          })
          r.on('error', () => resolve([503]))
          r.on('aborted', () => resolve([503]))
          r.on('end', () => {
            if (r.statusCode !== 200) return resolve([r.statusCode === 400 ? 400 : 503])
            const data = Buffer.concat(pieces)
            try {
              if (JSON.parse(data).model !== 'Kronos-base') throw Error()
            } catch {
              return resolve([503])
            }
            resolve([200, data])
          })
        },
      )
      req.setTimeout(45000, () => req.destroy())
      req.on('error', () => resolve([503]))
      req.end(body)
    })
  }
  return async function forecast(req, res) {
    function reply(code, body) {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(code, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...(code === 429 ? { 'Retry-After': '3' } : {}),
      })
      res.end(body || '{}')
    }
    try {
      if (req.method !== 'POST' || req.headers.origin !== forecastOrigin) return reply(403)
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(415)
      const length = Number(req.headers['content-length'])
      if (!Number.isSafeInteger(length) || length <= 0 || length > 65536) return reply(413)
      req.setTimeout(6000, () => req.destroy())
      const parts = []
      let size = 0
      for await (const part of req) {
        size += part.length
        if (size > length) return reply(413)
        parts.push(part)
      }
      if (size !== length) return reply(400)
      req.setTimeout(0)
      const body = Buffer.concat(parts)
      const key = createHash('sha256').update(body).digest('hex')
      if (cache.has(key)) return reply(200, cache.get(key))
      if (pending?.key === key) return reply(...(await pending.response))
      if (pending || Date.now() < nextAllowed) return reply(429)
      nextAllowed = Date.now() + 1000
      pending = { key, response: infer(body) }
      try {
        const [code, result] = await pending.response
        if (code === 200) {
          if (cache.size >= 48) cache.delete(cache.keys().next().value)
          cache.set(key, result)
        }
        reply(code, result)
      } finally {
        pending = null
      }
    } catch {
      reply(400)
    }
  }
}
