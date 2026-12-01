import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AtmosStatus } from '../shared/atmos';

const run = promisify(execFile);

/**
 * Two separate questions: can this build decode Atmos, and could this machine
 * carry it to something that can? The first answer is no for every Chromium
 * build (no EC-3/AC-4 decoder), so an Atmos stream is never handed to the
 * player — it is refused and the resolve falls through to FLAC instead.
 */
const PROBE = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$renderer = @(Get-AppxPackage -Name '*Dolby*' | Select-Object -ExpandProperty Name)",
  "$outputs = @(Get-PnpDevice -Class AudioEndpoint -Status OK | Where-Object { $_.FriendlyName -match 'HDMI|Digital Output|SPDIF|Receiver|AVR|Atmos' } | Select-Object -ExpandProperty FriendlyName)",
  "[pscustomobject]@{ renderer = $renderer; outputs = $outputs } | ConvertTo-Json -Compress"
].join('; ');

let cached: { at: number; value: AtmosStatus } | null = null;
const CACHE_MS = 10 * 60_000;

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && !!v);
  return typeof value === 'string' && value ? [value] : [];
}

export async function detectAtmos(): Promise<AtmosStatus> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;

  const base: AtmosStatus = {
    platform: process.platform,
    decodable: false,
    receiver: false,
    outputs: [],
    reason: ''
  };

  const settle = (value: AtmosStatus): AtmosStatus => {
    cached = { at: Date.now(), value };
    return value;
  };

  if (process.platform !== 'win32') {
    return settle({
      ...base,
      reason: 'Atmos detection is only wired up on Windows; the engine has no Dolby decoder here either.'
    });
  }

  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PROBE], {
      timeout: 8000,
      windowsHide: true
    });
    const parsed = JSON.parse(stdout.trim() || '{}') as { renderer?: unknown; outputs?: unknown };
    const outputs = asList(parsed.outputs);
    const receiver = asList(parsed.renderer).some((name) => /dolby/i.test(name));
    const reason = receiver
      ? 'Dolby Access is installed, but Wavy cannot decode EC-3/AC-4 itself, so Atmos is still not playable.'
      : outputs.length
        ? 'An HDMI or digital output is present, but no Dolby renderer and no decoder in the engine.'
        : 'No Atmos-capable output was found. Connect a receiver over HDMI, then install Dolby Access.';
    return settle({ ...base, receiver, outputs, reason });
  } catch {
    return settle({ ...base, reason: 'Could not read the audio outputs.' });
  }
}
