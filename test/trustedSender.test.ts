import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => unknown>()
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle(channel: string, fn: (...args: unknown[]) => unknown) {
      state.handlers.set(channel, fn);
    },
    on(channel: string, fn: (...args: unknown[]) => unknown) {
      state.listeners.set(channel, fn);
    }
  }
}));

import { ipcMain } from 'electron';
import {
  assertTrustedSender,
  isTrustedSender,
  markTrustedSender,
  withTrustedSenderGuard
} from '../src/main/trustedSender';

function fakeSender(id: number): {
  id: number;
  once: (event: string, cb: () => void) => void;
  destroy: () => void;
} {
  let onDestroy: (() => void) | undefined;
  return {
    id,
    once: (_event: string, cb: () => void) => {
      onDestroy = cb;
    },
    destroy: () => onDestroy?.()
  };
}

describe('trusted sender tracking', () => {
  it('trusts only marked webContents, until destroyed', () => {
    const wc = fakeSender(11);
    expect(isTrustedSender(wc as never)).toBe(false);
    expect(() => assertTrustedSender({ sender: wc } as never, 'wavy:test')).toThrow(/untrusted/);
    markTrustedSender(wc as never);
    expect(isTrustedSender(wc as never)).toBe(true);
    expect(() => assertTrustedSender({ sender: wc } as never, 'wavy:test')).not.toThrow();
    wc.destroy();
    expect(isTrustedSender(wc as never)).toBe(false);
  });
});

describe('withTrustedSenderGuard', () => {
  it('rejects untrusted senders for handlers registered inside the guard and restores ipcMain', () => {
    withTrustedSenderGuard(() => {
      ipcMain.handle('wavy:guarded', (e: { sender: unknown }) => {
        assertTrustedSender(e as never, 'wavy:guarded');
        return 'ok';
      });
      ipcMain.on('wavy:guarded-on', () => undefined);
    });

    const handler = state.handlers.get('wavy:guarded');
    expect(handler).toBeTypeOf('function');
    const good = fakeSender(21);
    markTrustedSender(good as never);
    expect(handler?.({ sender: good })).toBe('ok');
    expect(() => handler?.({ sender: fakeSender(22) })).toThrow(/untrusted IPC sender/);

    const listener = state.listeners.get('wavy:guarded-on');
    expect(() => listener?.({ sender: fakeSender(23) })).toThrow(/untrusted IPC sender/);

    // Outside the guard the original registration path is back (no sender check).
    ipcMain.handle('wavy:after', () => 'raw');
    expect(state.handlers.get('wavy:after')?.({ sender: fakeSender(99) })).toBe('raw');
  });
});
