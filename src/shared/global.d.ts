import type { Track, StreamInfo } from './types';

declare global {
  interface Window {
    wavy: {
      search(query: string): Promise<Track[]>;
      resolve(videoId: string): Promise<StreamInfo>;
      window(action: 'minimize' | 'maximize' | 'close'): void;
    };
  }
}

export {};
