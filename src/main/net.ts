/**
 * Give the main process's HTTP client room for YouTube's response headers.
 *
 * Node and Electron both hand global `fetch` to undici, which parses responses
 * with a 16 KiB cap on the header block and rejects anything larger with
 * `UND_ERR_HEADERS_OVERFLOW`. YouTube Music now answers its bootstrap request
 * (the one every Innertube client starts with) with ~16.7 KB of headers —
 * mostly Set-Cookie and report-to — so the request failed just past the limit.
 * undici reports that as a bare `TypeError: fetch failed`; the app then blamed
 * the listener's connection, and nothing worked while other traffic (the
 * account library, playback) did.
 *
 * Chromium already allows 256 KiB for the same headers, which is the budget the
 * renderer's own pages live within, so use it here too. It is a ceiling, not an
 * allocation: normal responses still cost only what they send.
 */
import { Agent, setGlobalDispatcher } from 'undici';

export const MAX_RESPONSE_HEADER_BYTES = 256 * 1024;

let installed = false;

export function installFetchLimits(): void {
  if (installed) return;
  installed = true;
  try {
    setGlobalDispatcher(new Agent({ maxHeaderSize: MAX_RESPONSE_HEADER_BYTES }));
  } catch (err) {
    // A tuning knob must never be the reason the app fails to start.
    console.error('[wavy] fetch limits not installed:', err);
  }
}
