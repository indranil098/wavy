import {
  artistNames,
  coreTitle,
  sharesArtist,
  versionMarkers,
  scoreVersion,
  versionQueries,
  type VersionCandidate,
  type VersionTarget
} from './audioVersion';

/**
 * Matching a track named by another service (Spotify) to the YouTube Music
 * recording that is that song.
 *
 * `scoreVersion` (built for music-video rows) is the strict judge and stays
 * the first word. Cross-service rows fail it for packaging reasons it was
 * never asked about — Spotify keeps the `feat.` tail in the title, credits
 * every featured artist, and the YouTube cut may be a "radio edit" with a
 * slightly different runtime — so a second, narrower pass follows, still
 * refusing anything that looks like a different take. Credits remain
 * mandatory in the relaxed pass: a same-titled song by somebody else is
 * worse than a reported miss.
 */

/** Markers that make a recording a different take, not just different packaging. */
const STRONG_TAKES = new Set([
  'remix',
  'remixed',
  'remixes',
  'live',
  'acoustic',
  'unplugged',
  'instrumental',
  'karaoke',
  'sped up',
  'speed up',
  'nightcore',
  'cover',
  'demo',
  'extended',
  'reprise'
]);

function contained(wantedCore: string, gotCore: string): boolean {
  if (wantedCore === gotCore) return true;
  return (
    wantedCore.length > 4 &&
    gotCore.length > 4 &&
    (wantedCore.includes(gotCore) || gotCore.includes(wantedCore))
  );
}

/** How confident we are [candidate] is the song [target] names, or null. */
export function scoreImportCandidate(candidate: VersionCandidate, target: VersionTarget): number | null {
  // Cross-service, both sides name an artist and they share nobody: the
  // strict judge would still accept on an exact title + runtime alone
  // (that rule exists for video rows, whose credits are unreliable). Here
  // a same-titled song by somebody else is exactly the wrong import.
  if (
    artistNames(target.artist ?? '').length &&
    artistNames(candidate.artist ?? '').length &&
    !sharesArtist(target.artist ?? '', candidate.artist ?? '')
  ) {
    return null;
  }
  const strict = scoreVersion(candidate, target);
  if (strict !== null) return strict;

  const wantedCore = coreTitle(target.title);
  const gotCore = coreTitle(candidate.title);
  if (!wantedCore || !contained(wantedCore, gotCore)) return null;

  // A different take is a different song here, whichever way round it came.
  const wantedMarks = new Set(versionMarkers(target.title));
  for (const mark of versionMarkers(candidate.title)) {
    if (STRONG_TAKES.has(mark) && !wantedMarks.has(mark)) return null;
  }

  if (!sharesArtist(target.artist ?? '', candidate.artist ?? '')) return null;
  const wantSeconds = typeof target.duration === 'number' ? target.duration : null;
  const gotSeconds = typeof candidate.duration === 'number' ? candidate.duration : null;
  const drift = wantSeconds !== null && gotSeconds !== null ? Math.abs(wantSeconds - gotSeconds) : null;
  if (drift !== null && drift > 15) return null;

  return (wantedCore === gotCore ? 600 : 250) + 1000 + (drift === null ? 0 : Math.max(0, 300 - drift * 4));
}

/** The best candidate that really is the song, most confident first. */
export function bestImportMatch<T extends VersionCandidate>(candidates: T[], target: VersionTarget): T | null {
  let best: { item: T; score: number } | null = null;
  for (const candidate of candidates) {
    const score = scoreImportCandidate(candidate, target);
    if (score === null) continue;
    if (!best || score > best.score) best = { item: candidate, score };
  }
  return best?.item ?? null;
}

/** Queries worth one songs-search each, best first (shared with the video matcher). */
export function importQueries(target: VersionTarget): string[] {
  return versionQueries(target);
}
