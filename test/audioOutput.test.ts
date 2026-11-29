import { describe, expect, it } from 'vitest';
import {
  audioOutputKindName,
  audioOutputTag,
  classifyAudioOutput,
  signalPathReport
} from '../src/shared/audioOutput';

const flac = { codec: 'FLAC', sampleRate: 96000, bitrate: 2304, kind: 'lossless' as const };
const aac = { codec: 'AAC', sampleRate: 48000, bitrate: 256, kind: 'high' as const };

describe('audio output classification', () => {
  it('recognises USB DACs before built-in audio', () => {
    expect(classifyAudioOutput('Topping DX3 Pro USB DAC')).toBe('usb');
    expect(classifyAudioOutput('USB Audio Device')).toBe('usb');
  });

  it('recognises built-in, Bluetooth and HDMI endpoints', () => {
    expect(classifyAudioOutput('MacBook Pro Speakers')).toBe('builtin');
    expect(classifyAudioOutput('AirPods Pro')).toBe('bluetooth');
    expect(classifyAudioOutput('DELL U2720Q HDMI')).toBe('hdmi');
    expect(classifyAudioOutput('Loopback')).toBe('other');
  });

  it('gives every kind a compact tag and a readable name', () => {
    expect(audioOutputTag('usb')).toBe('USB');
    expect(audioOutputTag('bluetooth')).toBe('BT');
    expect(audioOutputKindName('builtin')).toBe('Built-in');
  });
});

describe('signal path report', () => {
  it('calls a lossless Direct path clean, but never bit-perfect while shared', () => {
    const report = signalPathReport({ quality: flac, mode: 'direct', volume: 1, transition: 'off' });
    expect(report.tone).toBe('conditional');
    expect(report.title).toBe('Clean path');
    expect(report.detail).toMatch(/OS mixer/);
  });

  it('describes a clean shared path honestly instead of calling it broken', () => {
    const report = signalPathReport({ quality: flac, mode: 'shared', volume: 1, transition: 'off' });
    expect(report.tone).toBe('conditional');
    expect(report.title).toBe('Shared path');
    expect(report.detail).toMatch(/OS mixer/);
  });

  it('only calls the path bit-perfect when a native exclusive endpoint exists', () => {
    const report = signalPathReport({ quality: flac, mode: 'direct', volume: 1, transition: 'off', exclusive: true });
    expect(report.tone).toBe('clean');
    expect(report.title).toBe('Bit-perfect path');
  });

  it('blocks a lossy source and names the codec', () => {
    const report = signalPathReport({ quality: aac, mode: 'direct', volume: 1, transition: 'off' });
    expect(report.tone).toBe('blocked');
    expect(report.title).toBe('Lossy source');
    expect(report.detail).toMatch(/AAC/);
  });

  it('explains every app-side blocker', () => {
    const report = signalPathReport({ quality: flac, mode: 'shared', volume: 0.8, transition: 'automix' });
    expect(report.tone).toBe('conditional');
    expect(report.reasons).toEqual(expect.arrayContaining([
      expect.stringMatching(/AutoMix/),
      expect.stringMatching(/80%/),
      expect.stringMatching(/Normal output/)
    ]));
  });

  it('asks for a track before judging the chain', () => {
    const report = signalPathReport({ mode: 'direct', volume: 1, transition: 'off' });
    expect(report.tone).toBe('blocked');
    expect(report.title).toBe('No signal yet');
  });
});
