// mpv.mjs — one long-lived idle mpv daemon, controlled over JSON IPC.
// Windows: named pipe. POSIX: unix socket. (mpv resolves nothing itself —
// we hand it direct URLs or cache files, so gapless/prefetch live in our code.)

import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export class Mpv extends EventEmitter {
  constructor(bin, { ao } = {}) {
    super();
    this.bin = bin;
    this.pid = null;
    this.child = null;
    this.sock = null;
    this.reqId = 0;
    this.pending = new Map();
    this.buf = '';
    this.props = { pause: true, 'time-pos': 0, duration: 0, volume: 80 };
    this.pipeName = process.platform === 'win32'
      ? `\\\\.\\pipe\\wavy-terminal-${process.pid}`
      : path.join(os.tmpdir(), `wavy-terminal-${process.pid}.sock`);
    this.ao = ao || process.env.WAVY_TUI_AO || null;
  }

  async start() {
    const args = [
      '--idle=yes', '--no-video', '--quiet',
      `--input-ipc-server=${this.pipeName}`,
      '--volume=80'
    ];
    if (this.ao) args.push(`--ao=${this.ao}`);
    this.child = spawn(this.bin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    this.pid = this.child.pid;
    this.child.stderr.on('data', () => {});
    this.child.on('exit', (code) => { this.emit('exit', code); this.#onDisconnect(); });
    await this.#connectWithRetry(8000);
    for (const p of ['pause', 'time-pos', 'duration', 'volume']) {
      this.command(['observe_property', this.reqId + 1000 + p.length, p]).catch(() => {});
    }
    return this;
  }

  #connectWithRetry(timeoutMs) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const tryOnce = () => {
        const sock = net.connect(this.pipeName);
        sock.once('connect', () => {
          this.sock = sock;
          sock.on('data', (d) => this.#onData(d));
          sock.on('close', () => this.#onDisconnect());
          sock.on('error', () => {});
          resolve();
        });
        sock.once('error', () => {
          if (Date.now() - t0 > timeoutMs) reject(new Error('mpv IPC connect timed out'));
          else setTimeout(tryOnce, 120);
        });
      };
      tryOnce();
    });
  }

  #onDisconnect() {
    if (this.sock) { try { this.sock.destroy(); } catch {} this.sock = null; }
    for (const [id, p] of this.pending) { p.reject(new Error('mpv disconnected')); this.pending.delete(id); }
  }

  #onData(d) {
    this.buf += d.toString('utf8');
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx); this.buf = this.buf.slice(idx + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.request_id != null && this.pending.has(msg.request_id)) {
        const p = this.pending.get(msg.request_id);
        this.pending.delete(msg.request_id);
        if (msg.error && msg.error !== 'success') p.reject(new Error(msg.error));
        else p.resolve(msg.data);
      } else if (msg.event === 'property-change' && msg.name) {
        this.props[msg.name] = msg.data;
        this.emit('property', msg.name, msg.data);
      } else if (msg.event) {
        this.emit('event', msg.event, msg);
      }
    }
  }

  command(args) {
    if (!this.sock) return Promise.reject(new Error('mpv not connected'));
    const id = ++this.reqId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sock.write(JSON.stringify({ command: args, request_id: id }) + '\n');
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error('mpv command timeout')); }, 5000).unref?.();
    });
  }

  load(url) { return this.command(['loadfile', url, 'replace']); }
  setPause(paused) { this.props.pause = paused; return this.command(['set_property', 'pause', paused]).catch(() => {}); }
  seek(sec, mode = 'relative') { return this.command(['seek', sec, mode]).catch(() => {}); }
  setVolume(v) { this.props.volume = v; return this.command(['set_property', 'volume', Math.round(v)]).catch(() => {}); }
  stop() { return this.command(['stop']).catch(() => {}); }
  quit() {
    try { this.command(['quit']).catch(() => {}); } catch {}
    setTimeout(() => { try { this.child?.kill(); } catch {} }, 400).unref?.();
  }
}
