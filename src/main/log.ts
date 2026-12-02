import { app } from 'electron';
import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The main process's only voice in a packaged build.
 *
 * A windowed app on Windows has no console, so a failed IPC handler used to
 * leave nothing behind but a generic banner in the renderer. Everything worth
 * diagnosing after the fact lands in %APPDATA%/Wavy/wavy.log.
 */
const MAX_BYTES = 512 * 1024;
let target: string | null = null;

function file(): string | null {
  if (target) return target;
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    const p = join(dir, 'wavy.log');
    try {
      if (statSync(p).size > MAX_BYTES) truncateSync(p, 0);
    } catch {
      /* first run */
    }
    target = p;
    return target;
  } catch {
    return null;
  }
}

export function mainLog(tag: string, message: string): void {
  const p = file();
  console.log(`[wavy] ${tag}: ${message}`);
  if (!p) return;
  try {
    appendFileSync(p, `${new Date().toISOString()} [${tag}] ${message}\n`);
  } catch {
    /* logging must never be the thing that breaks the app */
  }
}

/**
 * undici hides every transport failure behind a bare `TypeError: fetch failed`
 * and puts the reason in `cause` (`UND_ERR_HEADERS_OVERFLOW`, ENOTFOUND, …).
 * Logging the message alone turned a precise fault into a vague one.
 */
function causeChain(err: unknown): string {
  const chain: string[] = [];
  let cur: unknown = (err as { cause?: unknown } | null)?.cause;
  for (let depth = 0; depth < 5 && cur != null; depth++) {
    if (cur instanceof Error) {
      const code = (cur as { code?: unknown }).code;
      chain.push(`${cur.name}: ${cur.message}${code ? ` (${String(code)})` : ''}`);
      cur = (cur as { cause?: unknown }).cause;
    } else {
      chain.push(String(cur));
      break;
    }
  }
  return chain.length ? `\n  caused by: ${chain.join('\n  caused by: ')}` : '';
}

/** Errors keep their stack — a message alone has cost hours before. */
export function logError(tag: string, err: unknown): void {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err);
  mainLog(tag, `${text}${causeChain(err)}`);
}
