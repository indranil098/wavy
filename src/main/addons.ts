import type { AddonProbe } from '../shared/addons';
import { defaultSettings, normaliseAddonBase, sanitiseSettingsSchema } from '../shared/addons';

const MANIFEST_TIMEOUT_MS = 6000;

/**
 * Fetch and vet a manifest without installing it. Failing here with a sentence
 * the user can act on is much better than failing at playback with a silent
 * miss, so every rejection names what was wrong with the address.
 */
export async function probeAddon(address: string): Promise<AddonProbe> {
  const base = normaliseAddonBase(address);
  if (!base) return { ok: false, error: 'Use an https address. Plain http only works on your own network.' };

  let res: Response;
  try {
    res = await fetch(`${base}/manifest.json`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS)
    });
  } catch {
    return { ok: false, error: 'The add-on did not answer. Check the address, then try again.' };
  }

  if (res.status === 404) {
    return {
      ok: false,
      error: 'No manifest.json at that address. Paste the full manifest link the add-on gives you.'
    };
  }
  if (!res.ok) return { ok: false, error: `The add-on answered HTTP ${res.status}.` };

  const body: unknown = await res.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'That address did not return a manifest.' };
  }
  const m = body as Record<string, unknown>;
  const resources = Array.isArray(m.resources)
    ? m.resources.filter((r): r is string => typeof r === 'string')
    : [];
  if (!resources.includes('search') && !resources.includes('stream')) {
    return { ok: false, error: 'That manifest declares neither search nor stream.' };
  }

  let host = base;
  try {
    host = new URL(base).host;
  } catch {
    /* normaliseAddonBase already proved this parses */
  }
  const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : host;
  const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : base;
  // Settings the add-on offers are installed with their defaults; the user can
  // change them in Settings, and every request carries the current values.
  const schema = sanitiseSettingsSchema(m.settings);
  return {
    ok: true,
    addon: {
      id,
      name,
      base,
      enabled: true,
      schema: schema.length ? schema : undefined,
      settings: schema.length ? defaultSettings(schema) : undefined
    },
    manifest: {
      id,
      name,
      version: typeof m.version === 'string' ? m.version : undefined,
      description: typeof m.description === 'string' ? m.description : undefined,
      resources,
      types: Array.isArray(m.types) ? m.types.filter((t): t is string => typeof t === 'string') : undefined,
      settings: schema.length ? schema : undefined
    }
  };
}