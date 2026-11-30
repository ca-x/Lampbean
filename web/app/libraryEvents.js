// Events invalidate views. Each view reloads from its normal authenticated API.
export function watchLibrary(listener) {
  if (!window.WebSocket) return () => {};
  let socket, retry, batchTimer, stopped = false, connectedOnce = false, delay = 800;
  const pending = new Set();
  function changed(kind) {
    pending.add(kind);
    if (batchTimer) return;
    batchTimer = setTimeout(() => {
      batchTimer = null;
      const events = new Set(pending);
      pending.clear();
      listener(events);
    }, 160);
  }
  function connect() {
    clearTimeout(retry);
    if (stopped || socket || document.hidden || !navigator.onLine) return;
    const url = new URL('/api/v1/events', location.origin);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => {
      delay = 800;
      if (connectedOnce) changed('refresh');
      connectedOnce = true;
    };
    ws.onmessage = event => {
      try {
        const kind = JSON.parse(event.data)?.event;
        if (typeof kind === 'string') changed(kind);
      } catch { /* Drop an unrecognized message; the API remains authoritative. */ }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      if (!stopped && !document.hidden && navigator.onLine) {
        retry = setTimeout(connect, delay);
        delay = Math.min(30000, delay * 2);
      }
    };
  }
  function visibility() {
    if (!document.hidden && navigator.onLine) connect();
    else {
      clearTimeout(retry);
      if (socket) {
        const closing = socket;
        socket = null;
        closing.close();
      }
    }
  }
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('online', visibility);
  window.addEventListener('offline', visibility);
  connect();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('online', visibility);
    window.removeEventListener('offline', visibility);
    clearTimeout(retry);
    clearTimeout(batchTimer);
    socket?.close();
  };
}
