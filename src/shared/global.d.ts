import type { Track, StreamInfo, LyricLine } from './types';

declare global {
  interface Window {
    wavy: {
      search(query: string): Promise<Track[]>;
      resolve(videoId: string): Promise<StreamInfo>;
      lyrics(input: {
        videoId: string;
        title: string;
        author: string;
        album?: string;
        duration?: number;
        provider?: string;
      }): Promise<LyricLine[] | null>;
      providers(): Promise<Array<{ id: string; name: string; wordLevel: boolean; note?: string }>>;
      imgdata(url: string): Promise<string>;
      window(action: 'minimize' | 'maximize' | 'close'): void;
    };
  }
}

export {};
