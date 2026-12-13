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

/** Shape of the narrow PiP-only preload (src/preload/pip.ts). */
interface PipPreloadApi {
  pipHello(): Promise<PipHello>;
  onPipState(cb: (state: PipSnapshot) => void): () => void;
  onPipPin(cb: (pinned: boolean) => void): () => void;
  pipSetPinned(pinned: boolean): void;
  pipAction(action: PipAction): void;
  pipResize(size: PipSize): void;
  pipClose(): void;
}

export function electronPipBridge(): PipBridge | null {
  const api = (window as unknown as { wavyPip?: PipPreloadApi }).wavyPip;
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
