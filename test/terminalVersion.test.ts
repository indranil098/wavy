import { describe, expect, it } from 'vitest';
import { assetVersion } from '../terminal/updater.mjs';

describe('terminal release asset version', () => {
  it('reads the terminal package version from the asset name, not the desktop tag', () => {
    expect(assetVersion('wavy-terminal-0.1.1-win-x64.zip')).toBe('0.1.1');
    expect(assetVersion('wavy-terminal-1.2.3-linux-x64.zip')).toBe('1.2.3');
    expect(assetVersion('wavy-terminal-12.0.10-macos-arm64.zip')).toBe('12.0.10');
  });

  it('returns empty when the name carries no version', () => {
    expect(assetVersion('wavy-terminal-win-x64.zip')).toBe('');
    expect(assetVersion('latest.yml')).toBe('');
    expect(assetVersion(undefined)).toBe('');
    expect(assetVersion(null)).toBe('');
  });
});
