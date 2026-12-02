/* Owns the WebSocket that carries the cue bus to the launcher's cue bridge.
   Audio blocks arrive from the cue-tap worklet on a MessagePort. */
let ws = null;
self.onmessage = (e) => {
  const d = e.data || {};
  if (d.port) {
    d.port.onmessage = (m) => {
      // Never queue up: if the socket is backed up, drop the block rather than
      // let the headphones fall behind the master.
      if (ws && ws.readyState === 1 && ws.bufferedAmount < 32768) ws.send(m.data.buffer);
    };
  }
  if (d.url) {
    ws = new WebSocket(d.url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => self.postMessage({ state: 'open' });
    ws.onmessage = (m) => self.postMessage({ state: 'msg', text: String(m.data) });
    ws.onclose = () => {
      ws = null;
      self.postMessage({ state: 'closed' });
    };
    ws.onerror = () => {};
  }
  if (d.close && ws) ws.close();
};
