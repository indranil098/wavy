export interface Track {
  videoId: string;
  title: string;
  author: string;
  /** the artist's channel id — the row links to their page when known */
  authorId?: string;
  /** seconds, parsed from "3:53" */
  duration?: number;
  thumb?: string;
  album?: string;
  /** the album's browse id (MPREb…) — the row links to the album when known */
  albumId?: string;
  /** true when the source is a music video (has video stream) */
  isVideo?: boolean;
}

export interface QualityInfo {
  /** 'OPUS' | 'AAC' | 'FLAC' */
  codec: string;
  /** Hz, e.g. 48000 */
  sampleRate: number;
  /** kbps */
  bitrate: number;
  kind: 'lossless' | 'high' | 'standard';
}

export interface StreamInfo {
  videoId: string;
  quality?: QualityInfo;
}

export interface LyricWord {
  text: string;
  /** ms */
  start: number;
  /** ms */
  end: number;
}

export interface LyricLine {
  time: number;
  text: string;
  /** word-level timing (Kugou KRC) when available */
  words?: LyricWord[];
}
