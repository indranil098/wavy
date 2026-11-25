import type { Track, StreamInfo, LyricLine } from './types';
import type { AuthAccount } from './account';

declare global {
  interface Window {
    wavy: {
      search(query: string): Promise<Track[]>;
      resolve(input: {
        videoId: string;
        source?: string;
        title?: string;
        author?: string;
        album?: string;
        duration?: number;
      }): Promise<StreamInfo>;
      lyrics(input: {
        videoId: string;
        title: string;
        author: string;
        album?: string;
        duration?: number;
        provider?: string;
      }): Promise<LyricLine[] | null>;
      providers(): Promise<Array<{ id: string; name: string; wordLevel: boolean; note?: string }>>;
      authStatus(): Promise<{ authed: boolean; account: AuthAccount | null }>;
      authConnect(): Promise<{ authed: boolean; account: AuthAccount | null }>;
      authDisconnect(): Promise<{ authed: boolean; account: AuthAccount | null }>;
      onAuthChanged(cb: (info: { authed: boolean; account: AuthAccount | null }) => void): void;
      homefeed(): Promise<Array<{ title: string; items: Array<{ id: string; kind: 'song' | 'playlist'; title: string; subtitle: string; thumb?: string }> }>>;
      playlist(id: string): Promise<Track[]>;
      suggestions(q: string): Promise<string[]>;
      libraryGet(): Promise<{
        recents: Track[];
        likes: Record<string, boolean>;
        session: { queue: Track[]; index: number } | null;
        settings?: { streamSource?: string };
      }>;
      libraryPatch(patch: {
        recents?: Track[];
        likes?: Record<string, boolean>;
        session?: { queue: Track[]; index: number } | null;
        settings?: { streamSource?: string };
      }): Promise<unknown>;
      imgdata(url: string): Promise<string>;
      onQuality(cb: (info: { videoId: string; quality: StreamInfo['quality'] }) => void): void;
      window(action: 'minimize' | 'maximize' | 'close'): void;
    };
  }
}

export {};
