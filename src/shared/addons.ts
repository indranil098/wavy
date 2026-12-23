/**
 * Community add-ons: small HTTP services that answer a fixed set of endpoints
 * (`/search`, `/stream/:id`, optionally `/resolve-isrc/:isrc`) and describe
 * themselves in a manifest the user pastes into Settings.
 *
 * The protocol is the Eclipse/BitChord family. Wavy never trusts an add-on with
 * playback: a resolved URL is fetched by the main-process stream proxy exactly
 * like any other source, so a hijacked reply still cannot run code.
 */

export type AddonSettingType = 'select' | 'toggle' | 'text' | 'number';

export interface AddonSettingOption {
  label: string;
  value: string;
}

/** One control the add-on's manifest asked for, rendered in Settings. */
export interface AddonSetting {
  key: string;
  type: AddonSettingType;
  label?: string;
  description?: string;
  default?: string;
  options?: AddonSettingOption[];
  placeholder?: string;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number;
}

export interface AddonRef {
  id: string;
  name: string;
  /** origin plus optional path prefix; the manifest sits at `${base}/manifest.json` */
  base: string;
  enabled: boolean;
  /** the manifest's own controls, kept so Settings can rebuild the form offline */
  schema?: AddonSetting[];
  /** values chosen in Settings, sent on every request as query params */
  settings?: Record<string, string>;
}

export interface AddonManifest {
  id?: string;
  name?: string;
  version?: string;
  description?: string;
  resources?: string[];
  types?: string[];
  settings?: AddonSetting[];
}

/** What Settings shows after pasting an address, before anything is installed. */
export interface AddonProbe {
  ok: boolean;
  error?: string;
  addon?: AddonRef;
  manifest?: AddonManifest;
}

/** The controls Resonance's manifest declares, kept in sync with the live copy. */
const RESONANCE_SETTINGS: AddonSetting[] = [
  {
    key: 'quality',
    type: 'select',
    label: 'Audio quality',
    description: 'What Resonance should ask Qobuz for.',
    default: 'lossless',
    options: [
      { label: 'Lossless (best available)', value: 'lossless' },
      { label: 'Hi-Res only (24-bit, 88.2 kHz+)', value: 'hires_only' },
      { label: 'High (MP3 320)', value: 'high' },
      { label: 'Dolby Atmos (TIDAL only)', value: 'dolby_atmos' }
    ]
  }
];

/**
 * Shipped preset. Resonance is the one community add-on that answers search and
 * stream with no account of its own. It ships DISABLED: an enabled add-on
 * receives every search (title, artist, album, duration) before any other
 * source is asked, and a fresh install must not send listening metadata to a
 * third party by default. Settings → Add-ons can switch it on — the list (and
 * that choice) is the user's after the first edit.
 */
export const DEFAULT_ADDONS: AddonRef[] = [
  {
    id: 'dev.resonance.hifi',
    name: 'Resonance',
    base: 'https://resonance.web.id',
    enabled: false,
    schema: RESONANCE_SETTINGS,
    settings: defaultSettings(RESONANCE_SETTINGS)
  }
];

const SETTING_TYPES: AddonSettingType[] = ['select', 'toggle', 'text', 'number'];

/** Keep only the fields Settings knows how to draw; anything else is dropped. */
export function sanitiseSettingsSchema(input: unknown): AddonSetting[] {
  if (!Array.isArray(input)) return [];
  const out: AddonSetting[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const key = typeof r.key === 'string' ? r.key.trim() : '';
    const type = (typeof r.type === 'string' ? r.type.toLowerCase() : 'text') as AddonSettingType;
    if (!key || seen.has(key) || !SETTING_TYPES.includes(type)) continue;
    seen.add(key);
    const options = Array.isArray(r.options)
      ? r.options.flatMap((o) => {
          if (!o || typeof o !== 'object') return [];
          const option = o as Record<string, unknown>;
          const value = typeof option.value === 'string' ? option.value : '';
          if (!value) return [];
          return [{ label: typeof option.label === 'string' && option.label ? option.label : value, value }];
        })
      : [];
    // a select with nothing to choose is not a control
    if (type === 'select' && !options.length) continue;
    out.push({
      key,
      type,
      label: typeof r.label === 'string' ? r.label : undefined,
      description: typeof r.description === 'string' ? r.description : undefined,
      default:
        typeof r.default === 'string'
          ? r.default
          : typeof r.default === 'number'
            ? String(r.default)
            : r.default === true
              ? 'true'
              : r.default === false
                ? 'false'
                : undefined,
      options: options.length ? options : undefined,
      placeholder: typeof r.placeholder === 'string' ? r.placeholder : undefined,
      maxLength: typeof r.maxLength === 'number' ? r.maxLength : undefined,
      min: typeof r.min === 'number' ? r.min : undefined,
      max: typeof r.max === 'number' ? r.max : undefined,
      step: typeof r.step === 'number' ? r.step : undefined
    });
    if (out.length >= 12) break;
  }
  return out;
}

/** The values a freshly installed add-on starts with. */
export function defaultSettings(schema: AddonSetting[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of schema) if (field.default !== undefined) values[field.key] = field.default;
  return values;
}

/**
 * Plain http is normalised only for a local host. Callers still apply the main
 * egress policy (src/main/egress.ts), which requires the explicit
 * WAVY_ALLOW_LOCAL_SOURCES opt-in for a local source server.
 */
function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

/**
 * Reduce what the user pasted — a manifest URL, a base URL, or a bare host — to
 * the base every request is built from. Returns null when it is not usable.
 */
export function normaliseAddonBase(input: string): string | null {
  let raw = (input ?? '').trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    const secure = url.protocol === 'https:';
    if (!secure && !(url.protocol === 'http:' && isLocalHost(url.hostname))) return null;
    const path = url.pathname.replace(/\/+$/, '').replace(/\/manifest\.json$/i, '');
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return null;
  }
}