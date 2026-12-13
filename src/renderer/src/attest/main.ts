import type { WebPoSignalOutput } from 'bgutils-js/shared-types';
import { BotGuardClient, getChallenge } from 'bgutils-js/botguard';
import { WebPoMinter } from 'bgutils-js/webpo';
import { buildURL, getHeaders } from 'bgutils-js/utils';

declare global {
  interface Window {
    wavyAttest: {
      ready(): void;
      onRequest(cb: (id: number, binding: string) => void): void;
      reply(id: number, token: string | null): void;
    };
  }
}

/**
 * PO token factory — runs in a REAL hidden Chromium window on purpose.
 *
 * YouTube's BotGuard probes the runtime environment; shimmed environments
 * (Node + jsdom) pass minting but receive a "fallback token" that Google
 * then rejects downstream — playback dies past the first 1 MiB. A real
 * browser context attests for real. This window stays hidden and answers
 * mint requests from the main process.
 */

const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo'; // BotGuard request key, constant across clients
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const FALLBACK_TTL_MS = 12 * 60 * 60 * 1000; // Google's own default when TTL is omitted

let minter: WebPoMinter | null = null;
let expiresAt = 0;
let attesting: Promise<void> | null = null;

async function attest(): Promise<void> {
  const challenge = await getChallenge({
    requestKey: REQUEST_KEY,
    fetchFunction: (...args: Parameters<typeof fetch>) => fetch(...args)
  });

  const interpreterJavascript =
    challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!interpreterJavascript) throw new Error('BotGuard challenge carried no interpreter script');

  // Injected as a real <script> — the VM registers itself on `window` under `globalName`.
  // Keyed by hash so a re-attest reuses the loaded VM.
  const interpreterId = challenge.interpreterHash ?? 'botguard-interpreter';
  if (!document.getElementById(interpreterId)) {
    // Loaded from a blob: URL (and awaited) so the page CSP can allow blob:
    // scripts instead of 'unsafe-inline' — the one inline-script hole this
    // page would otherwise need for BotGuard's VM.
    const script = document.createElement('script');
    script.id = interpreterId;
    script.type = 'text/javascript';
    script.src = URL.createObjectURL(new Blob([interpreterJavascript], { type: 'text/javascript' }));
    document.head.appendChild(script);
    await new Promise<void>((resolve, reject) => {
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener('error', () => reject(new Error('BotGuard interpreter failed to load')), {
        once: true
      });
    });
  }

  const botguard = await BotGuardClient.create({
    globalName: challenge.globalName,
    globalObject: window as unknown as Record<string, unknown>,
    program: challenge.program
  });

  const webPoSignalOutput = [] as unknown as WebPoSignalOutput;
  const botguardResponse = await botguard.snapshot({ webPoSignalOutput });

  const response = await fetch(buildURL('GenerateIT'), {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify([REQUEST_KEY, botguardResponse])
  });
  if (!response.ok) throw new Error(`GenerateIT returned HTTP ${response.status}`);

  const [integrityToken, estimatedTtlSecs, , websafeFallbackToken] = (await response.json()) as [
    string?,
    number?,
    number?,
    string?
  ];

  // A fallback token means Google did not trust this runtime — it mints tokens
  // that look normal but are rejected downstream. Treat as failure.
  if (!integrityToken) {
    throw new Error(
      `No integrity token (fallback present: ${Boolean(websafeFallbackToken)})`
    );
  }

  minter = await WebPoMinter.create({ integrityToken }, webPoSignalOutput);
  expiresAt = Date.now() + Math.max((estimatedTtlSecs ?? 0) * 1000 - REFRESH_MARGIN_MS, FALLBACK_TTL_MS / 2);
  console.log('[wavy-attest] attested, ttl seconds:', estimatedTtlSecs ?? 'default');
}

async function ensure(): Promise<void> {
  if (minter && Date.now() < expiresAt) return;
  if (!attesting) {
    attesting = attest()
      .catch((err) => {
        console.error('[wavy-attest] attestation failed:', err);
        minter = null;
      })
      .finally(() => {
        attesting = null;
      });
  }
  await attesting;
  if (!minter) throw new Error('attestation failed');
}

window.wavyAttest.onRequest(async (id, binding) => {
  try {
    await ensure();
    const token = minter ? await minter.mintAsWebsafeString(binding) : null;
    window.wavyAttest.reply(id, token);
  } catch (err) {
    console.error('[wavy-attest] mint failed:', err);
    window.wavyAttest.reply(id, null);
  }
});

window.wavyAttest.ready();
// Warm the attestation immediately — first play shouldn't wait for BotGuard
void ensure();
