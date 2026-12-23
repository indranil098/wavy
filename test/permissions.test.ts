import { describe, expect, it } from 'vitest';
import { ALLOWED_APP_PERMISSIONS, isAllowedAppPermission } from '../src/shared/permissions';

describe('app permission allowlist', () => {
  it('allows only the two capabilities the renderer uses', () => {
    expect([...ALLOWED_APP_PERMISSIONS].sort()).toEqual([
      'clipboard-sanitized-write',
      'speaker-selection'
    ]);
    expect(isAllowedAppPermission('clipboard-sanitized-write')).toBe(true);
    expect(isAllowedAppPermission('speaker-selection')).toBe(true);
  });

  it('denies remote-content capabilities by default', () => {
    for (const p of [
      'media',
      'display-capture',
      'geolocation',
      'notifications',
      'clipboard-read',
      'midi',
      'midiSysex',
      'hid',
      'serial',
      'usb',
      'window-management',
      'pointerLock',
      'fullscreen',
      'unknown'
    ]) {
      expect(isAllowedAppPermission(p), p).toBe(false);
    }
  });
});
