import type { PipAction, PipHello, PipSize, PipSnapshot } from '../../../shared/pip';

/**
 * The card only knows this narrow surface, never Electron itself. That keeps
 * the real window and the dev preview running the exact same component.
 */
export interface PipBridge {
  hello(): Promise<PipHello>;
  onState(cb: (state: PipSnapshot) => void): () => void;
  onPin(cb: (pinned: boolean) => void): () => void;
  setPinned(pinned: boolean): void;
  action(action: PipAction): void;
  resize(size: PipSize): void;
  close(): void;
}

export function electronPipBridge(): PipBridge | null {
  if (!('wavy' in window)) return null;
  const api = window.wavy;
  if (!api || typeof api.pipHello !== 'function') return null;
  return {
    hello: () => api.pipHello(),
    onState: (cb) => api.onPipState(cb),
    onPin: (cb) => api.onPipPin(cb),
    setPinned: (pinned) => api.pipSetPinned(pinned),
    action: (action) => api.pipAction(action),
    resize: (size) => api.pipResize(size),
    close: () => api.pipClose()
  };
}
