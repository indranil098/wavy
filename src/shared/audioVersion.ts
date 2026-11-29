/**
 * Matching a music-video upload to the catalogue recording it promotes.
 *
 * Liked Music is whatever the account thumbs-upped, and a thumbs-up can land
 * on an official music video as easily as on the song page. The list should
 * still read as a library of recordings, so a video row is replaced by the
 * song YouTube Music itself would have put there — and the judgement of
 * whether a search result *is* that song lives here, where it can be tested
 * without a network.
 *
 * Both failure modes are silent and both are bad: too loose and the library
 * quietly swaps in a cover, a remix or a sped-up edit under the right title;
 * too strict and a plainly correct match is refused and the video upload
 * stays in a list that is supposed to be made of songs.
 *
 * The rule that avoids both is the one BitChord's TrackMatcher documents:
 * split a title into the words that carry identity, the words that mark a
 * *different take* (live, remix, instrumental), and the packaging the
 * services disagree about (the film name, "Official Video", featured
 * artists). Only the first two are allowed to veto; duration and credits rank
 * what is left, and a music video is allowed to run longer than its release.
 */

/** words that mean "a different recording of the same song" */
const VERSION_MARKERS: readonly string[] = [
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
  'slowed',
  'nightcore',
  'extended',
  'reprise',
  'cover',
  'demo',
  'radio edit'
];

/** "feat. X", "ft. X", "with X" and "(From \"Film\")" are credits, not identity */
const CREDIT_TAIL = /\s*[([（【]?\s*(?:feat|ft|featuring|with)\b.*$/i;

function lower(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}

function debracket(title: string): string {
  return title
    .replace(/[([（【][^)\]]*[)\]]/g, ' ')
    .replace(/\s*[-–—]\s*(?:official|lyrics?|audio|video|visuali[sz]er|hd|4k|m\/v)\b.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Case/punctuation-insensitive words that identify the song, packaging removed. */
export function coreTitle(title: string): string {
  return lower(debracket(title))
    .replace(CREDIT_TAIL, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Which take this title names — empty for the ordinary album cut. */
export function versionMarkers(title: string): string[] {
  const text = ` ${lower(title).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ')} `;
  const found = new Set<string>();
  for (const marker of VERSION_MARKERS) {
    if (text.includes(` ${marker} `)) found.add(marker);
  }
  return [...found].sort();
}

const ARTIST_SPLIT = /\s*(?:,|&|\/|\+|;|\bfeat\.?\b|\bft\.?\b|\bwith\b|\bx\b)\s*/i;

/** A credit blob ("A, B & C feat. D") as comparable names. */
export function artistNames(value: string): string[] {
  return lower(value)
    .split(ARTIST_SPLIT)
    .map((name) =>
      name
        .replace(/\b(official|topic|vevo|records|music|the)\b/gi, ' ')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((name) => name.length > 1);
}

/** Whether the two credits name at least one of the same people. */
export function sharesArtist(wanted: string, got: string): boolean {
  const have = artistNames(got);
  return artistNames(wanted).some((name) => have.some((other) => other === name || other.includes(name) || name.includes(other)));
}

export interface VersionTarget {
  title: string;
  artist?: string;
  /** runtime in seconds, when the video row carried one */
  duration?: number | null;
}

export interface VersionCandidate extends VersionTarget {
  videoId: string;
}

/** The first credited artist — who a catalogue files the recording under. */
export function primaryArtist(artist: string): string {
  const first = artistNames(artist)[0] ?? '';
  return first;
}

/**
 * What to type into a songs search, best query first.
 *
 * Deliberately not the raw video title: "Song (Official Video) | Film" is
 * packaging the catalogue never stored, and asking for it scores the right
 * row down or drops it entirely.
 */
export function versionQueries(target: VersionTarget): string[] {
  const core = coreTitle(target.title);
  if (!core) return [];
  const artist = primaryArtist(target.artist ?? '');
  const out = artist ? [`${core} ${artist}`, core] : [core];
  // A video title often reads "Artist - Song | Producer". The song is one
  // segment of that line, and the whole line is a query no catalogue answers.
  // Longer segments are asked first: a bare one-word segment is as likely to be
  // "Prod" as it is to be the title, and each query costs a search.
  const segments = target.title
    .split(/\s*[|–—]\s*|\s+-\s+/)
    .map((segment) => coreTitle(segment))
    .filter((key) => key && key !== core && key !== artist);
  const longer = segments.filter((key) => key.split(' ').length >= 2);
  const single = segments.filter((key) => key.split(' ').length === 1 && key.length >= 4);
  for (const key of [...longer, ...single]) {
    out.push(artist && !key.includes(artist) ? `${key} ${artist}` : key);
  }
  return [...new Set(out)].slice(0, 5);
}

/**
 * How confident it is that [candidate] is the song [target] was a video of,
 * or null when it is not. Null is the ordinary answer and the safe one.
 */
export function scoreVersion(candidate: VersionCandidate, target: VersionTarget): number | null {
  const wantedCore = coreTitle(target.title);
  const gotCore = coreTitle(candidate.title);
  if (!wantedCore || !gotCore) return null;
  const exact = wantedCore === gotCore;
  const contained =
    !exact && wantedCore.length > 4 && gotCore.length > 4 && (wantedCore.includes(gotCore) || gotCore.includes(wantedCore));
  if (!exact && !contained) return null;
  // Asking for the live take must not land on the album cut, and the reverse
  // is just as wrong: the markers describe the recording, not the packaging.
  const wantedMarks = versionMarkers(target.title).join('|');
  const gotMarks = versionMarkers(candidate.title).join('|');
  if (wantedMarks !== gotMarks) return null;

  const credited = sharesArtist(target.artist ?? '', candidate.artist ?? '');
  const wantSeconds = typeof target.duration === 'number' ? target.duration : null;
  const gotSeconds = typeof candidate.duration === 'number' ? candidate.duration : null;
  const drift = wantSeconds !== null && gotSeconds !== null ? Math.abs(wantSeconds - gotSeconds) : null;
  // A music video carries visual intros and outros the release does not, so a
  // runtime gap is credible only while the credits agree. With no shared credit
  // the runtime has to vouch for the match on its own, to the second.
  if (!credited && (drift === null || drift > 2)) return null;
  const titleBonus = exact ? 600 : 250;
  const artistBonus = credited ? 1000 : 0;
  const runtimeBonus = drift === null ? 0 : Math.max(0, 300 - drift);
  return titleBonus + artistBonus + runtimeBonus;
}

/** The best candidate that really is the recording, most confident first. */
export function bestVersion<T extends VersionCandidate>(candidates: T[], target: VersionTarget): T | null {
  let best: { item: T; score: number } | null = null;
  for (const candidate of candidates) {
    // a video row can never stand in for the song it was resolved from
    const score = scoreVersion(candidate, target);
    if (score === null) continue;
    if (!best || score > best.score) best = { item: candidate, score };
  }
  return best?.item ?? null;
}
