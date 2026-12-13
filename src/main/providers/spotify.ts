import type { Track } from '../../shared/types';
import type { UnmatchedImportTrack } from '../../shared/imported';
import { importQueries, scoreImportCandidate } from '../../shared/importMatch';
import { searchForMatch } from './youtube';
import type { SpotifyTrackMeta } from './spotifyEmbed';
import { mainLog } from '../log';

/**
 * Spotify names songs; YouTube Music plays them. Matching is one songs-search
 * per track (queries from the shared matcher, best first), scored by
 * `scoreImportCandidate` — exact title + shared credit, never a different
 * take. Searches run three at a time and repeat titles (a chorus-heavy
 * playlist lists the same recording twice) are asked about once.
 *
 * Unmatched tracks are reported, not guessed: showing the user "2 songs
 * couldn't be matched" beats quietly importing a cover under the right name.
 */

const MATCH_CONCURRENCY = 3;

const matchCache = new Map<string, Promise<Track | null>>();

function cacheKey(meta: SpotifyTrackMeta): string {
  return `${meta.title.trim().toLowerCase()}|${meta.artist.trim().toLowerCase()}|${meta.duration ?? ''}`;
}

async function matchOne(meta: SpotifyTrackMeta): Promise<Track | null> {
  const target = { title: meta.title, artist: meta.artist, duration: meta.duration ?? null };
  let best: Track | null = null;
  let bestScore = -1;
  for (const query of importQueries(target).slice(0, 3)) {
    let rows: Track[] = [];
    try {
      rows = await searchForMatch(query);
    } catch {
      rows = [];
    }
    for (const row of rows) {
      const score = scoreImportCandidate(
        {
          videoId: row.videoId,
          title: row.title,
          artist: row.author,
          duration: typeof row.duration === 'number' ? row.duration : null
        },
        target
      );
      if (score !== null && score > bestScore) {
        best = row;
        bestScore = score;
      }
    }
    // Exact title + shared credit (600 + 1000 + runtime) — more searching
    // buys nothing, and a 50-song playlist is 50 searches already.
    if (bestScore >= 1600) break;
  }
  if (!best) return null;
  return {
    ...best,
    author: best.author || meta.artist,
    album: best.album ?? meta.album,
    duration: best.duration ?? meta.duration
  };
}

function matchCached(meta: SpotifyTrackMeta): Promise<Track | null> {
  const key = cacheKey(meta);
  const hit = matchCache.get(key);
  if (hit) return hit;
  const job = matchOne(meta).catch(() => null);
  matchCache.set(key, job);
  return job;
}

/** Match every Spotify track to its YouTube Music song, order preserved. */
export async function matchSpotifyTracks(
  metas: SpotifyTrackMeta[]
): Promise<{ tracks: Track[]; unmatched: UnmatchedImportTrack[] }> {
  const matched: Array<Track | null> = Array.from({ length: metas.length }, () => null);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < metas.length) {
      const at = next++;
      matched[at] = await matchCached(metas[at]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(MATCH_CONCURRENCY, metas.length) }, () => worker()));

  // Second pass for the misses, one at a time: search occasionally drops a
  // query under burst load (a 50-song playlist is 50+ searches), and those
  // songs demonstrably exist — the diagnostic runs matched them perfectly.
  // Bypasses the cache so a transient failure isn't remembered as truth.
  for (let at = 0; at < metas.length; at++) {
    if (matched[at]) continue;
    matchCache.delete(cacheKey(metas[at]!));
    matched[at] = await matchOne(metas[at]!).catch(() => null);
  }

  const tracks: Track[] = [];
  const unmatched: UnmatchedImportTrack[] = [];
  metas.forEach((meta, i) => {
    const track = matched[i];
    if (track) tracks.push(track);
    else unmatched.push({ title: meta.title, artist: meta.artist || undefined });
  });
  mainLog('import', `spotify match: ${tracks.length} matched, ${unmatched.length} unmatched of ${metas.length}`);
  return { tracks, unmatched };
}
