import { writeFileSync } from 'node:fs';
const list = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = list.find(t => t.type === 'page' && t.url.includes('5173'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map(); const logs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method === 'Runtime.consoleAPICalled') {
    const txt = m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 150);
    if (txt && m.params.type === 'error') logs.push(`[err] ${txt.slice(0, 100)}`);
  }
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable');
await sleep(3500);
const r = await send('Runtime.evaluate', { expression: `(() => JSON.stringify({
  shelves: [...document.querySelectorAll('.section-title')].map(e => e.textContent),
  cards: document.querySelectorAll('.feed-card').length,
  brokenThumbs: [...document.querySelectorAll('.feed-thumb')].filter(i => !i.complete || i.naturalWidth === 0).length
}))()`, returnByValue: true });
console.log('HOME:', r.result?.result?.value);
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('C:/Users/indra/AppData/Local/Temp/130-home-full.png', Buffer.from(shot.result.data, 'base64'));
console.log('errors:', logs.join('|').slice(0, 200) || '(none)');
process.exit(0);
