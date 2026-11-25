const list = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = list.find(t => t.type === 'page' && !t.url.includes('attest'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const r = await send('Runtime.evaluate', { expression: `(() => {
  const btn = document.querySelector('.player-close');
  if (!btn) return 'NO BUTTON';
  const rect = btn.getBoundingClientRect();
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const top = document.elementFromPoint(cx, cy);
  return JSON.stringify({
    btnRect: { x: Math.round(cx), y: Math.round(cy) },
    topElement: top?.className?.toString?.() ?? top?.tagName,
    isBtnItself: top === btn || btn.contains(top),
    playerClass: document.querySelector('.player')?.className
  });
})()`, returnByValue: true });
console.log('HIT-TEST:', r.result?.result?.value);
process.exit(0);
