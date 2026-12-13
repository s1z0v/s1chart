// A fresh connection always starts with a replacement snapshot, including backfill.
export function stream(url, receive, notify) {
  let closed = false,
    socket = null,
    retry,
    watch,
    attempt = 0
  function detach() {
    clearTimeout(watch)
    const client = socket
    socket = null
    if (!client) return
    client.onmessage = client.onclose = client.onerror = null
    if (client.readyState < WebSocket.CLOSING) client.close()
  }
  function open() {
    if (closed) return
    notify('connecting')
    if (closed) return
    const client = (socket = new WebSocket(url))
    let ready = false
    function reconnect() {
      if (closed || client !== socket) return
      // A dead peer may never finish the close handshake. Retire this socket now.
      detach()
      notify('reconnecting')
      if (!closed) retry = setTimeout(open, Math.min(10000, 500 * 2 ** attempt++))
    }
    function arm() {
      clearTimeout(watch)
      watch = setTimeout(reconnect, 25000)
    }
    arm()
    client.onmessage = (e) => {
      if (closed || client !== socket || client.readyState !== WebSocket.OPEN) return
      try {
        const msg = JSON.parse(e.data)
        if (!ready && msg.type !== 'history') throw Error('Expected history')
        if (msg.type === 'history' && !Array.isArray(msg.bars)) throw Error('Expected bar array')
        receive(msg)
      } catch {
        if (!closed) notify('invalid')
        reconnect()
        return
      }
      if (closed || client !== socket) return
      arm()
      if (!ready) {
        ready = true
        attempt = 0
        notify('streaming')
      }
    }
    client.onerror = client.onclose = reconnect
  }
  function close() {
    closed = true
    clearTimeout(retry)
    detach()
  }
  return { open, close }
}
