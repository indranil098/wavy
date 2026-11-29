/**
 * Audio output model shared by the renderer and its tests.
 *
 * Wavy plays through Chromium's audio engine, so it can choose an OS endpoint
 * but it cannot take exclusive ownership of it. The UI must never call a shared
 * path "bit-perfect" — the report below only returns `clean` when a native
 * exclusive backend says it has one.
 */
import type { QualityInfo } from './types';

export type AudioOutputMode = 'shared' | 'direct';
export type AudioOutputKind = 'builtin' | 'usb' | 'bluetooth' | 'hdmi' | 'other';
export type SignalTone = 'clean' | 'conditional' | 'blocked';

export interface SignalReport {
  tone: SignalTone;
  title: string;
  detail: string;
  /** Short, ordered reasons for the UI's expandable detail line. */
  reasons: string[];
}

const BLUETOOTH = /bluetooth|airpods|buds|wireless|beats|jbl|bose|soundcore|wh-?1000|wf-?1000/i;
const HDMI = /hdmi|displayport|display port|monitor|television|\btv\b/i;
const USB = /\busb\b|\bdac\b|audio interface|focusrite|scarlett|topping|schiit|fiio|if i|zen dac|dragonfly|mojo|chord|\brme\b|\bmotu\b|audient|steinberg|presonus|universal audio|apollo|komplete/i;
const BUILTIN = /built.?in|internal|macbook|imac|realtek|high definition audio|speakers?|headphones?|analog/i;

/** Best-effort label classification. Labels are free text from the OS. */
export function classifyAudioOutput(label: string): AudioOutputKind {
  if (BLUETOOTH.test(label)) return 'bluetooth';
  if (HDMI.test(label)) return 'hdmi';
  if (USB.test(label)) return 'usb';
  if (BUILTIN.test(label)) return 'builtin';
  return 'other';
}

export function audioOutputTag(kind: AudioOutputKind): string {
  switch (kind) {
    case 'usb':
      return 'USB';
    case 'builtin':
      return 'INT';
    case 'bluetooth':
      return 'BT';
    case 'hdmi':
      return 'HDMI';
    default:
      return 'OUT';
  }
}

export function audioOutputKindName(kind: AudioOutputKind): string {
  switch (kind) {
    case 'usb':
      return 'USB / DAC';
    case 'builtin':
      return 'Built-in';
    case 'bluetooth':
      return 'Bluetooth';
    case 'hdmi':
      return 'HDMI / display';
    default:
      return 'Audio output';
  }
}

export interface SignalPathInput {
  quality?: QualityInfo;
  mode: AudioOutputMode;
  volume: number;
  transition: 'off' | 'crossfade' | 'automix';
  /** True only when a native backend has opened the endpoint exclusively. */
  exclusive?: boolean;
}

export function signalPathReport(input: SignalPathInput): SignalReport {
  const { quality, mode, volume, transition, exclusive = false } = input;
  if (!quality) {
    return {
      tone: 'blocked',
      title: 'No signal yet',
      detail: 'Start a track so Wavy can read its codec and sample rate.',
      reasons: ['No track loaded.']
    };
  }

  const reasons: string[] = [];
  if (quality.kind !== 'lossless') {
    reasons.push(`${quality.codec} at ${quality.bitrate || 'unknown'} kbps is lossy.`);
  }
  if (transition !== 'off') {
    reasons.push('AutoMix or crossfade is changing the signal.');
  }
  if (volume < 0.995) {
    reasons.push(`Wavy's volume is at ${Math.round(volume * 100)}%, not 100%.`);
  }
  if (mode !== 'direct') {
    reasons.push('Normal output passes through Wavy effects and the OS mixer.');
  }
  if (!exclusive) {
    reasons.push('The OS mixer is shared; a native exclusive endpoint is not available.');
  }

  if (quality.kind !== 'lossless') {
    return {
      tone: 'blocked',
      title: 'Lossy source',
      detail: reasons[0] + ' Choose Auto or Monochrome and play a FLAC track for a clean path.',
      reasons
    };
  }

  const cleanAppPath = mode === 'direct' && transition === 'off' && volume >= 0.995;
  if (cleanAppPath && exclusive) {
    return {
      tone: 'clean',
      title: 'Bit-perfect path',
      detail: 'Lossless source, no Wavy DSP, and exclusive device access.',
      reasons
    };
  }
  if (cleanAppPath) {
    return {
      tone: 'conditional',
      title: 'Clean path',
      detail: 'Lossless and free of Wavy DSP. The OS mixer is still in the path, so the endpoint may resample.',
      reasons
    };
  }
  if (mode === 'shared' && transition === 'off' && volume >= 0.995) {
    return {
      tone: 'conditional',
      title: 'Shared path',
      detail: 'Lossless, but Wavy effects and the OS mixer are in the path. Normal playback is expected to be shared.',
      reasons
    };
  }

  return {
    tone: reasons.length ? 'conditional' : 'blocked',
    title: 'Not a clean path yet',
    detail: reasons.slice(0, 2).join(' '),
    reasons
  };
}
