import { useEffect, useState, useSyncExternalStore } from 'react';
import { useStore } from '../store';
import {
  getAudioOutput,
  initAudioOutput,
  refreshAudioOutputs,
  selectAudioOutput,
  setAudioOutputMode,
  subscribeAudioOutput,
  testAudioOutput
} from '../audio/output';
import {
  audioOutputKindName,
  audioOutputTag,
  signalPathReport,
  type AudioOutputMode
} from '../../../shared/audioOutput';

function formatRate(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '—';
  return `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1)} kHz`;
}

export function OutputSettings() {
  const output = useSyncExternalStore(subscribeAudioOutput, getAudioOutput, getAudioOutput);
  const quality = useStore((s) => s.quality);
  const volume = useStore((s) => s.volume);
  const transitionMode = useStore((s) => s.transitionMode);
  const setTransitionMode = useStore((s) => s.setTransitionMode);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    void initAudioOutput();
  }, []);

  const report = signalPathReport({
    quality: quality ?? undefined,
    mode: output.mode,
    volume,
    transition: transitionMode,
    exclusive: false
  });
  const active = output.deviceId
    ? (output.devices.find((d) => d.id === output.deviceId)?.label ?? 'Selected device')
    : 'System default';
  const rate = output.sampleRate || quality?.sampleRate || 0;
  const format = quality
    ? `${quality.codec} · ${formatRate(rate)}${quality.kind === 'lossless' ? ' · lossless' : ''}`
    : 'No track playing';

  const chooseMode = (mode: AudioOutputMode) => {
    setTestError(null);
    if (mode === 'direct') setTransitionMode('off');
    setAudioOutputMode(mode);
  };

  const chooseDevice = (id: string) => {
    setTestError(null);
    void selectAudioOutput(id).catch(() => undefined);
  };

  const runTest = async () => {
    setTesting(true);
    setTestError(null);
    try {
      await testAudioOutput();
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'The test tone could not play.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="output-settings">
      <div className="output-devices" role="radiogroup" aria-label="Audio output device">
        <button
          type="button"
          role="radio"
          aria-checked={output.deviceId === ''}
          className={`output-device${output.deviceId === '' ? ' is-on' : ''}`}
          onClick={() => chooseDevice('')}
          disabled={output.switching}
        >
          <span className="output-device__tag">SYS</span>
          <span className="output-device__copy">
            <b>System default</b>
            <small>Follows the OS default</small>
          </span>
          <span className="output-device__check" aria-hidden="true">
            {output.deviceId === '' ? '✓' : ''}
          </span>
        </button>
        {output.devices.map((device) => {
          const selected = output.deviceId === device.id;
          return (
            <button
              key={device.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`output-device${selected ? ' is-on' : ''}`}
              onClick={() => chooseDevice(device.id)}
              disabled={output.switching}
            >
              <span className="output-device__tag">{audioOutputTag(device.kind)}</span>
              <span className="output-device__copy">
                <b>{device.label}</b>
                <small>{audioOutputKindName(device.kind)}</small>
              </span>
              <span className="output-device__check" aria-hidden="true">
                {selected ? '✓' : ''}
              </span>
            </button>
          );
        })}
      </div>
      {output.devices.length === 0 && (
        <p className="output-empty">
          Play a track once, then refresh — Chromium withholds device names until it has
          opened the audio engine.
        </p>
      )}

      <div className="output-mode" role="radiogroup" aria-label="Output signal path">
        <button
          type="button"
          role="radio"
          aria-checked={output.mode === 'shared'}
          className={`output-mode__card${output.mode === 'shared' ? ' is-on' : ''}`}
          onClick={() => chooseMode('shared')}
        >
          <span className="output-mode__top">
            <b>Normal</b>
            <span className="output-mode__dot" aria-hidden="true" />
          </span>
          <small>OS mixer, EQ, AutoMix and crossfade all available.</small>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={output.mode === 'direct'}
          className={`output-mode__card${output.mode === 'direct' ? ' is-on' : ''}`}
          onClick={() => chooseMode('direct')}
        >
          <span className="output-mode__top">
            <b>Direct</b>
            <span className="output-mode__dot" aria-hidden="true" />
          </span>
          <small>Bypasses Wavy's EQ and sweeps. Transitions turn off.</small>
        </button>
      </div>

      <div className="output-native">
        <span className="output-native__tag">NAT</span>
        <div className="output-native__copy">
          <b>Exclusive device access</b>
          <small>WASAPI / ASIO on Windows, hog mode on macOS. Needs a native audio engine.</small>
        </div>
        <span className="output-native__state">Not in this build</span>
      </div>

      <div className={`output-report is-${report.tone}`} role="status" aria-live="polite">
        <span className="output-report__dot" aria-hidden="true" />
        <div className="output-report__copy">
          <b>{report.title}</b>
          <small>{report.detail}</small>
        </div>
        <span className="output-report__format">{format}</span>
      </div>

      <div className="output-meta">
        <span>{active}</span>
        <span>{output.channels} ch</span>
        <span>{output.mode === 'direct' ? 'EQ / sweeps off' : 'Shared mix'}</span>
      </div>

      <div className="output-actions">
        <button type="button" className="ghost-btn" onClick={() => void runTest()} disabled={testing || output.switching}>
          {testing ? 'Playing…' : 'Test output'}
        </button>
        <button type="button" className="ghost-btn" onClick={() => void refreshAudioOutputs()}>
          Refresh devices
        </button>
      </div>

      {(output.error || testError) && (
        <p className="output-error" role="alert">
          {output.error || testError}
        </p>
      )}

      <p className="output-note">
        Lossless source + Direct + 100% volume is the cleanest path this build can take.
        Chromium still shares the OS mixer, so the endpoint can resample; Wavy does not
        call that bit-perfect.
      </p>
    </div>
  );
}
