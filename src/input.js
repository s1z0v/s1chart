// Extrapolate screen motion only. Never feed this result back into the camera.
export function projectedDrag(samples, now) {
  if (samples.length !== 3) return 0
  const [a, b, c] = samples
  const dt1 = b.t - a.t,
    dt2 = c.t - b.t,
    age = now - c.t
  if (!(dt1 >= 1 && dt1 <= 32 && dt2 >= 1 && dt2 <= 32 && age >= 0 && age < 24)) return 0
  const v = (c.x - b.x) / dt2,
    prior = (b.x - a.x) / dt1
  if (!(v * prior > 0 && Math.abs(v) > 0.05 && Math.abs(v - prior) < 0.2 + 0.35 * Math.abs(v)))
    return 0
  if (Math.abs(c.y - b.y) > Math.abs(c.x - b.x)) return 0
  return Math.max(-8, Math.min(8, v * Math.min(age + 1, 9)))
}

export function bind(canvas, api) {
  const contacts = new Map(),
    abort = new AbortController()
  let candidate = null,
    dragging = false
  const samples = []
  function reset() {
    samples.length = 0
    dragging = false
    api.settle()
  }
  function sample(e) {
    if (!api.predictive()) return
    const batch = e.getCoalescedEvents?.() || []
    for (const m of batch.length ? batch : [e]) {
      const t = m.timeStamp
      if (t === samples.at(-1)?.t) samples.pop()
      if (t < samples.at(-1)?.t) samples.length = 0
      samples.push({ x: m.clientX, y: m.clientY, t })
      if (samples.length > 3) samples.shift()
    }
  }
  function cancel() {
    reset()
    candidate = null
    for (const id of contacts.keys())
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    contacts.clear()
  }
  const doc = canvas.ownerDocument
  doc.addEventListener('visibilitychange', cancel, { signal: abort.signal })
  doc.defaultView.addEventListener('blur', cancel, { signal: abort.signal })
  const on = (type, fn) =>
    canvas.addEventListener(type, fn, { signal: abort.signal, passive: false })
  function point(e) {
    const r = canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const w = () => Math.max(1, canvas.clientWidth - 72)
  const span = () => {
    const [a, b] = contacts.values()
    return { width: Math.max(4, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2 }
  }
  on('pointerdown', (e) => {
    if (e.button !== 0 || contacts.size >= 2) return
    reset()
    if (!contacts.size) sample(e)
    canvas.setPointerCapture(e.pointerId)
    contacts.set(e.pointerId, point(e))
    candidate = api.tap && contacts.size === 1 ? { ...point(e), id: e.pointerId } : null
    api.inspect(contacts.size === 1 ? point(e) : null)
  })
  on('pointermove', (e) => {
    const prev = contacts.get(e.pointerId),
      next = point(e)
    if (!prev) {
      if (e.pointerType === 'mouse' && !contacts.size) api.inspect(next)
      return
    }
    if (contacts.size === 1) sample(e)
    if (candidate) {
      if (Math.hypot(next.x - candidate.x, next.y - candidate.y) < 6) return
      candidate = null
    }
    if (contacts.size === 2) {
      const old = span()
      contacts.set(e.pointerId, next)
      const current = span()
      api.zoom(old.width / current.width, old.x / w())
      api.pan((old.x - current.x) / w())
      api.inspect(null)
    } else {
      contacts.set(e.pointerId, next)
      const dx = next.x - prev.x
      dragging = api.drag(-dx / w()) && Math.abs(dx) > Math.abs(next.y - prev.y)
      if (!dragging) reset()
      api.inspect(next)
    }
  })
  for (const type of ['lostpointercapture', 'pointerup', 'pointercancel'])
    on(type, (e) => {
      if (contacts.has(e.pointerId)) reset()
      const tap = type === 'pointerup' && candidate?.id === e.pointerId && contacts.has(e.pointerId)
      if (candidate?.id === e.pointerId) candidate = null
      const origin = contacts.get(e.pointerId)
      contacts.delete(e.pointerId)
      if (tap) {
        const p = point(e)
        if (Math.hypot(p.x - origin.x, p.y - origin.y) < 6) api.tap(origin)
      }
      if (type === 'pointercancel') api.inspect(null)
    })
  on('pointerleave', (e) => {
    if (!contacts.size && e.pointerType === 'mouse') api.inspect(null)
  })
  on('wheel', (e) => {
    reset()
    candidate = null
    e.preventDefault()
    const pos = point(e)
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) api.pan((e.deltaX || e.deltaY) / w())
    else
      api.zoom(
        Math.exp(Math.max(-0.6, Math.min(0.6, e.deltaY * (e.deltaMode ? 0.05 : 0.002)))),
        pos.x / w(),
      )
    api.inspect(pos)
  })
  // Double taps on data must never jump out of a historical window.
  on('dblclick', (e) => {
    const p = point(e)
    if (p.x >= canvas.clientWidth - 72 || p.y >= canvas.clientHeight - 31) api.live()
  })
  on('keydown', (e) => {
    const f = {
      ArrowLeft: () => api.pan(-0.1),
      ArrowRight: () => api.pan(0.1),
      '+': () => api.zoom(0.8),
      '-': () => api.zoom(1.25),
      End: api.live,
      Escape: () => {
        api.inspect(null)
        api.tap?.(null)
      },
    }[e.key]
    if (f) {
      reset()
      e.preventDefault()
      f()
    }
  })
  return {
    offset(now) {
      return dragging && contacts.size === 1 ? projectedDrag(samples, now) : 0
    },
    reset,
    cancel,
    release() {
      abort.abort()
      cancel()
    },
  }
}
