import {
  applyOutputDevice,
  audioContext,
  onAudioGraphReady,
  setDirectSignalPath
} from './decks';
import {
  classifyAudioOutput,
  type AudioOutputKind,
  type AudioOutputMode
} from '../../../shared/audioOutput';

export interface AudioOutputDevice {
  id: string;
  label: string;
  kind: AudioOutputKind;
}

export interface AudioOutputState {
  devices: AudioOutputDevice[];
  /** '' is the system default, matching AudioContext.setSinkId(). */
  deviceId: string;
  mode: AudioOutputMode;
  supported: boolean;
  switching: boolean;
  error: string | null;
  sampleRate: number;
  channels: number;
}

const DEVICE_KEY = 'wavy.output.device';
const MODE_KEY = 'wavy.output.mode';
const listeners = new Set<() => void>();
let initialized = false;
let state: AudioOutputState = {
  devices: [],
  deviceId: '',
  mode: 'shared',
  supported: typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype,
  switching: false,
  error: null,
  sampleRate: 0,
  channels: 2
};

function readDevice(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    return saved === 'default' ? '' : (saved ?? '');
  } catch {
    return '';
  }
}

function readMode(): AudioOutputMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'direct' ? 'direct' : 'shared';
  } catch {
    return 'shared';
  }
}

function persist(): void {
  try {
    localStorage.setItem(DEVICE_KEY, state.deviceId);
    localStorage.setItem(MODE_KEY, state.mode);
  } catch {
    // private mode / storage disabled — the session still works
  }
}

function emit(): void {
  for (const fn of listeners) fn();
}

function setState(patch: Partial<AudioOutputState>): void {
  state = { ...state, ...patch };
  emit();
}

function errorText(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') return 'The OS blocked that output. Allow audio device access and try again.';
    if (err.name === 'NotFoundError') return 'That device is no longer connected.';
    if (err.name === 'AbortError') return 'The device could not be opened. Try the system default.';
    return err.message || err.name;
  }
  return err instanceof Error ? err.message : String(err);
}

function refreshFormat(): void {
  const context = audioContext();
  if (!context) return;
  const channels = context.destination.maxChannelCount || 2;
  if (context.sampleRate !== state.sampleRate || channels !== state.channels) {
    setState({ sampleRate: context.sampleRate, channels });
  }
}

export function subscribeAudioOutput(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getAudioOutput(): AudioOutputState {
  return state;
}

const KIND_ORDER: Record<AudioOutputKind, number> = {
  usb: 0,
  builtin: 1,
  bluetooth: 2,
  hdmi: 3,
  other: 4
};

/** Enumerate endpoints and drop Chromium's aliases that cannot be selected. */
export async function refreshAudioOutputs(): Promise<void> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    setState({ error: 'This build cannot list audio outputs.' });
    return;
  }
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const seen = new Set<string>();
    const devices = all
      .filter((d) => d.kind === 'audiooutput')
      .filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .filter((d) => {
        if (seen.has(d.deviceId)) return false;
        seen.add(d.deviceId);
        return true;
      })
      .map((d, index) => {
        const label = d.label || `Output ${index + 1}`;
        return { id: d.deviceId, label, kind: classifyAudioOutput(label) };
      })
      .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label));

    // Before the first play Chromium may return no output devices at all.
    // Keep the saved id in that case; only fall back when the list is real and
    // the chosen endpoint is genuinely gone.
    const selectedExists = !state.deviceId || devices.some((d) => d.id === state.deviceId);
    const fallback = devices.length > 0 && !selectedExists;
    setState({
      devices,
      deviceId: fallback ? '' : state.deviceId,
      supported: typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype,
      error: fallback ? 'The selected device disconnected. Switched to the system default.' : state.error
    });
    if (fallback) {
      persist();
      await applyOutputDevice('').catch(() => undefined);
    }
  } catch (err) {
    setState({ error: errorText(err) });
  }
}

export async function selectAudioOutput(deviceId: string): Promise<void> {
  const previous = state.deviceId;
  setState({ switching: true, error: null });
  try {
    await applyOutputDevice(deviceId);
    setState({ deviceId, switching: false });
    persist();
    refreshFormat();
  } catch (err) {
    setState({ deviceId: previous, switching: false, error: errorText(err) });
    throw err;
  }
}

export function setAudioOutputMode(mode: AudioOutputMode): void {
  setDirectSignalPath(mode === 'direct');
  setState({ mode });
  persist();
}

async function setSinkOn(context: AudioContext, id: string): Promise<void> {
  const fn = (context as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId;
  if (typeof fn === 'function') await fn.call(context, id);
}

/** A short, quiet tone confirms which endpoint is actually live. */
export async function testAudioOutput(): Promise<void> {
  let context = audioContext();
  let temporary: AudioContext | null = null;
  try {
    if (!context) {
      context = new AudioContext();
      temporary = context;
      if (state.deviceId) await setSinkOn(context, state.deviceId);
    }
    await context.resume();
    const now = context.currentTime;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.02);
    gain.gain.setValueAtTime(0.045, now + 0.55);
    gain.gain.linearRampToValueAtTime(0, now + 0.7);
    osc.connect(gain).connect(context.destination);
    await new Promise<void>((resolve) => {
      osc.onended = () => resolve();
      osc.start(now);
      osc.stop(now + 0.72);
    });
  } finally {
    if (temporary) await temporary.close().catch(() => undefined);
  }
}

/**
 * Called once at startup. The graph may not exist yet; the sink id is stored
 * for ensureGraph() and the elements are primed for the first play.
 */
export async function initAudioOutput(): Promise<void> {
  if (initialized) return;
  initialized = true;
  state = { ...state, deviceId: readDevice(), mode: readMode() };
  onAudioGraphReady(() => {
    refreshFormat();
    if (state.deviceId) {
      void applyOutputDevice(state.deviceId)
        .then(() => setState({ error: null }))
        .catch(() => undefined);
    }
  });
  setDirectSignalPath(state.mode === 'direct');
  await refreshAudioOutputs();
  await applyOutputDevice(state.deviceId).catch((err) => {
    setState({ error: errorText(err) });
  });
  navigator.mediaDevices?.addEventListener('devicechange', () => {
    void refreshAudioOutputs();
  });
}
