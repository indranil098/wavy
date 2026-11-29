import { useId } from 'react';
import type { ReactNode } from 'react';

/**
 * The feed's generated artwork, ported from BitChord's TopPicksShelf.kt:
 * the two "Made for You" stations (folded chevrons, fan of shards), the
 * artist collage, the release sleeve and the mood emblems. They are vector
 * rather than images because the app never gets an artist asset for a card
 * it invents itself.
 */

/** Folded arrows nested on the left edge — BitChord's PersonalLayers. */
const PERSONAL_LAYERS = [
  { rest: 1, tip: 1, deep: '#FE5065', light: '#FC657C' },
  { rest: 0.66, tip: 0.66, deep: '#FB594C', light: '#FC776D' },
  { rest: 0.43, tip: 0.43, deep: '#FB6729', light: '#F98A48' },
  { rest: 0.21, tip: 0.21, deep: '#F98A48', light: '#FBB070' }
];

export function PersonalStationArt() {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 300 400" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#F7334F" />
          <stop offset="0.38" stopColor="#FA6094" />
          <stop offset="0.75" stopColor="#F02A4A" />
          <stop offset="1" stopColor="#EE213D" />
        </linearGradient>
        {PERSONAL_LAYERS.map((layer, i) => (
          <linearGradient key={i} id={`${id}-l${i}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor={layer.deep} />
            <stop offset="1" stopColor={layer.light} />
          </linearGradient>
        ))}
      </defs>
      <rect width="300" height="400" fill={`url(#${id}-bg)`} />
      {PERSONAL_LAYERS.map((layer, i) => (
        <polygon
          key={i}
          points={`0,0 ${300 * layer.tip},${200} 0,400`}
          fill={`url(#${id}-l${i})`}
        />
      ))}
    </svg>
  );
}

const DISCOVERY_EDGES = [0, 0.24, 0.44, 0.62, 0.78, 0.91, 1.02];
const DISCOVERY_TOP = ['#3A2496', '#2F4FB0', '#3B30A0', '#2E7FB8', '#27988A', '#3C8DA8'];
const DISCOVERY_BOTTOM = ['#3A2496', '#333EA4', '#2F62B6', '#288B99', '#3477BA', '#42A296'];

export function DiscoveryStationArt() {
  const id = useId().replace(/:/g, '');
  const shards = (edgeY: number, colors: string[]) =>
    DISCOVERY_EDGES.slice(1).map((edge, i) => {
      const previous = DISCOVERY_EDGES[i];
      return {
        key: `${edgeY}-${i}`,
        points: `300,200 ${300 * previous},${edgeY} ${300 * edge},${edgeY}`,
        color: colors[i % colors.length]
      };
    });
  const top = shards(0, DISCOVERY_TOP);
  const bottom = shards(400, DISCOVERY_BOTTOM);
  return (
    <svg viewBox="0 0 300 400" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2A869F" />
          <stop offset="1" stopColor="#3477BA" />
        </linearGradient>
        <linearGradient id={`${id}-arrow`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#502798" />
          <stop offset="0.55" stopColor="#421C88" />
          <stop offset="1" stopColor="#4A2292" />
        </linearGradient>
      </defs>
      <rect width="300" height="400" fill={`url(#${id}-bg)`} />
      {[...top, ...bottom].map((shard) => (
        <polygon key={shard.key} points={shard.points} fill={shard.color} opacity="0.92" />
      ))}
      <polygon points="0,0 300,200 0,400" fill={`url(#${id}-arrow)`} />
      <polygon points="0,34 262,200 0,366" fill="#3C1981" opacity="0.35" />
    </svg>
  );
}

/** BitChord's six vivid backdrops, picked by the artist's name. */
const COLLAGE_PALETTES: Array<[string, string]> = [
  ['#8F3F00', '#FF6A0F'],
  ['#2D8A20', '#4FD22C'],
  ['#173E9E', '#2F7BFF'],
  ['#4A1E99', '#8A4BFF'],
  ['#0B6E6E', '#14B8A6'],
  ['#8E1426', '#F0364F']
];

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * One artist large and up to two related ones smaller, as BitChord's
 * ArtistCollageArt draws them: centre x, centre y and diameter as shares of
 * the card.
 */
export function ArtistCollageArt({ name, images }: { name: string; images: string[] }) {
  const [top, bottom] = COLLAGE_PALETTES[hash(name) % COLLAGE_PALETTES.length];
  const slots =
    images.length <= 1
      ? [{ cx: 0.5, cy: 0.34, d: 0.66 }]
      : images.length === 2
        ? [
            { cx: 0.4, cy: 0.28, d: 0.6 },
            { cx: 0.72, cy: 0.52, d: 0.36 }
          ]
        : [
            { cx: 0.37, cy: 0.257, d: 0.594 },
            { cx: 0.76, cy: 0.48, d: 0.333 },
            { cx: 0.457, cy: 0.608, d: 0.29 }
          ];
  return (
    <div className="hf-collage" style={{ background: `linear-gradient(${top}, ${bottom})` }}>
      {slots.map((slot, i) =>
        images[i] ? (
          <img
            key={i}
            src={images[i]}
            alt=""
            draggable={false}
            style={{
              left: `${(slot.cx - slot.d / 2) * 100}%`,
              top: `${(slot.cy - slot.d / 2) * 100}%`,
              width: `${slot.d * 100}%`,
              height: `${slot.d * 100}%`
            }}
          />
        ) : null
      )}
    </div>
  );
}

export type MoodStyle = {
  /** flat colour, as Apple Music draws a mood */
  background: string;
  /** the pale outline the emblem is drawn in */
  stroke: string;
  /** the line above a title on the tinted card */
  eyebrow: string;
  emblem: EmblemName;
};

type EmblemName =
  | 'bolt'
  | 'heart'
  | 'star'
  | 'rings'
  | 'spiral'
  | 'moon'
  | 'wave'
  | 'sun'
  | 'flame'
  | 'car'
  | 'pad'
  | 'rain';

/** BitChord's mood colours, keyed by the names YouTube Music actually returns. */
const MOOD_STYLES: Record<string, Omit<MoodStyle, 'emblem'> & { emblem: EmblemName }> = {
  energy: { background: '#1EBD38', stroke: '#E2F6A2', eyebrow: '#E8FF9C', emblem: 'bolt' },
  energize: { background: '#1EBD38', stroke: '#E2F6A2', eyebrow: '#E8FF9C', emblem: 'bolt' },
  relax: { background: '#31AFF3', stroke: '#B4E9FF', eyebrow: '#D6F3FF', emblem: 'wave' },
  chill: { background: '#138A86', stroke: '#A6F0E6', eyebrow: '#A6F0E6', emblem: 'wave' },
  'feeling blue': { background: '#253AB2', stroke: '#6CC4FF', eyebrow: '#A9DBFF', emblem: 'rain' },
  sad: { background: '#253AB2', stroke: '#6CC4FF', eyebrow: '#A9DBFF', emblem: 'rain' },
  'feel good': { background: '#F2A900', stroke: '#FFE8A0', eyebrow: '#FFF27A', emblem: 'sun' },
  focus: { background: '#F28400', stroke: '#FFD6A4', eyebrow: '#FFE2B8', emblem: 'rings' },
  heartbreak: { background: '#EA3520', stroke: '#FFA690', eyebrow: '#FFC9BC', emblem: 'heart' },
  romance: { background: '#F34CA0', stroke: '#FFB8DC', eyebrow: '#FFD0EA', emblem: 'heart' },
  love: { background: '#F34CA0', stroke: '#FFB8DC', eyebrow: '#FFD0EA', emblem: 'heart' },
  'after hours': { background: '#3A1F78', stroke: '#C9B6FF', eyebrow: '#E6DDFF', emblem: 'moon' },
  sleep: { background: '#26266E', stroke: '#C2C6FF', eyebrow: '#DDE0FF', emblem: 'moon' },
  'alone time': { background: '#2C6E8C', stroke: '#A9E2F5', eyebrow: '#CFEFFA', emblem: 'spiral' },
  party: { background: '#C2287A', stroke: '#FFC0E0', eyebrow: '#FFD8EC', emblem: 'star' },
  commuting: { background: '#17855F', stroke: '#A8EFD0', eyebrow: '#CBF7E4', emblem: 'car' },
  commute: { background: '#17855F', stroke: '#A8EFD0', eyebrow: '#CBF7E4', emblem: 'car' },
  gaming: { background: '#239A2A', stroke: '#B8FFB0', eyebrow: '#D5FFCF', emblem: 'pad' },
  workout: { background: '#8DB014', stroke: '#EFFFA8', eyebrow: '#F4FFC4', emblem: 'bolt' },
  fitness: { background: '#8DB014', stroke: '#EFFFA8', eyebrow: '#F4FFC4', emblem: 'bolt' },
  monsoon: { background: '#2C6E8C', stroke: '#A9E2F5', eyebrow: '#CFEFFA', emblem: 'rain' },
  motivation: { background: '#C01E4A', stroke: '#FFB3C6', eyebrow: '#FFD3DE', emblem: 'flame' },
  morning: { background: '#F08C1A', stroke: '#FFE2A6', eyebrow: '#FFF0CC', emblem: 'sun' },
  evening: { background: '#2A3A8C', stroke: '#B8C6FF', eyebrow: '#D8E0FF', emblem: 'moon' },
  'eating & cooking': { background: '#D9621A', stroke: '#FFD3A8', eyebrow: '#FFE6CC', emblem: 'sun' },
  home: { background: '#0E8A6C', stroke: '#A8F2DB', eyebrow: '#CBF9EC', emblem: 'sun' },
  outdoors: { background: '#4C8A1E', stroke: '#D4F5A8', eyebrow: '#E5FBC8', emblem: 'sun' },
  social: { background: '#E0507A', stroke: '#FFD0DE', eyebrow: '#FFE3EB', emblem: 'star' },
  sports: { background: '#1C6CD0', stroke: '#B8D8FF', eyebrow: '#D6E9FF', emblem: 'rings' },
  summertime: { background: '#FF8C00', stroke: '#FFE6A8', eyebrow: '#FFF1CC', emblem: 'sun' },
  holiday: { background: '#C62828', stroke: '#FFC8C8', eyebrow: '#FFE0E0', emblem: 'star' },
  weekend: { background: '#7A3CC2', stroke: '#E2CCFF', eyebrow: '#EFE2FF', emblem: 'spiral' },
  wellbeing: { background: '#36A98A', stroke: '#C6F7E6', eyebrow: '#DDFBF2', emblem: 'heart' },
  work: { background: '#3E63C9', stroke: '#C4D2FF', eyebrow: '#DDE5FF', emblem: 'rings' }
};

const MOOD_EMBLEMS: EmblemName[] = ['bolt', 'heart', 'star', 'rings', 'spiral', 'moon', 'wave', 'sun'];

/** Moods the account's Explore page names in a language or way the map misses. */
const FALLBACK_MOODS: MoodStyle[] = [
  { background: '#2D8A20', stroke: '#D4F5A8', eyebrow: '#E5FBC8', emblem: 'sun' },
  { background: '#173E9E', stroke: '#C0D8FF', eyebrow: '#DCE9FF', emblem: 'wave' },
  { background: '#4A1E99', stroke: '#DCC8FF', eyebrow: '#EBDDFF', emblem: 'spiral' },
  { background: '#0B6E6E', stroke: '#B5FFF3', eyebrow: '#D3FFF9', emblem: 'rings' },
  { background: '#8E1426', stroke: '#FFC4CC', eyebrow: '#FFDCE2', emblem: 'heart' },
  { background: '#8F3F00', stroke: '#FFC48A', eyebrow: '#FFDCBB', emblem: 'flame' }
];

/** A mood's colour and emblem: known ones verbatim, the rest stable per name. */
export function moodStyle(title: string): MoodStyle {
  const key = title.trim().toLowerCase();
  const known = MOOD_STYLES[key];
  if (known) return known;
  const palette = FALLBACK_MOODS[hash(key) % FALLBACK_MOODS.length];
  return { ...palette, emblem: MOOD_EMBLEMS[hash(key) % MOOD_EMBLEMS.length] };
}

function emblem(name: EmblemName): ReactNode {
  switch (name) {
    case 'bolt':
      return <polygon points="58,8 30,54 48,54 42,92 70,44 52,44" />;
    case 'heart':
      return (
        <path d="M50 84C28 68 12 55 12 39a17 17 0 0 1 31-9l7 8 7-8a17 17 0 0 1 31 9c0 16-16 29-38 45z" />
      );
    case 'star':
      return <polygon points="50,10 61,38 91,40 68,59 75,89 50,72 25,89 32,59 9,40 39,38" />;
    case 'rings':
      return (
        <>
          <circle cx="50" cy="50" r="12" />
          <circle cx="50" cy="50" r="26" />
          <circle cx="50" cy="50" r="39" />
        </>
      );
    case 'spiral':
      return (
        <path d="M50 50c0-3 2-5 5-5s5 3 5 7-4 8-9 8-11-5-11-12 6-14 14-14 18 8 18 19-9 22-22 22-26-11-26-26" />
      );
    case 'moon':
      return <path d="M64 12a38 38 0 1 0 24 58 30 30 0 0 1-24-58z" />;
    case 'wave':
      return <path d="M8 50c8-14 16-14 24 0s16 14 24 0 16-14 24 0M8 70c8-14 16-14 24 0s16 14 24 0 16-14 24 0" />;
    case 'sun':
      return (
        <>
          <circle cx="50" cy="50" r="18" />
          <path d="M50 12v12M50 76v12M12 50h12M76 50h12M23 23l9 9M68 68l9 9M77 23l-9 9M32 68l-9 9" />
        </>
      );
    case 'flame':
      return <path d="M50 10c14 16 6 26 14 34 5 5 12 6 12 17a26 26 0 0 1-52 0c0-14 10-20 16-30 5-8 6-14 10-21z" />;
    case 'car':
      return (
        <>
          <path d="M14 62l8-22a8 8 0 0 1 8-6h40a8 8 0 0 1 8 6l8 22v16H14z" />
          <path d="M22 40h56M30 62h8M62 62h8" />
        </>
      );
    case 'pad':
      return (
        <>
          <rect x="12" y="32" width="76" height="38" rx="16" />
          <path d="M34 44v14M27 51h14M62 46h.1M70 56h.1" />
        </>
      );
    case 'rain':
      return (
        <>
          <path d="M24 58a16 16 0 0 1 2-32 22 22 0 0 1 42 4 14 14 0 0 1 4 28z" />
          <path d="M32 70l-6 14M50 70l-6 14M68 70l-6 14" />
        </>
      );
  }
}

/**
 * One mood tile's emblem: a pale outline on the mood's flat colour. The
 * colour is painted by the tile, so the same art fills a square card and a
 * portrait pick without the emblem being cropped.
 */
export function MoodArt({ style }: { style: MoodStyle }) {
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
    >
      <g
        fill="none"
        stroke={style.stroke}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.82"
        transform="translate(6 6) scale(0.88)"
      >
        {emblem(style.emblem)}
      </g>
    </svg>
  );
}
