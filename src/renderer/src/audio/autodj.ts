import { backDeck, deckFor, frontDeck, isFront, setMixVolume } from './decks';
import type { TrackAnalysis } from './analysis';
import { analysisOf, ensureAnalysis } from './analysis';
import { nowSec } from './automix/clock';
import { startLoopBed, type LoopBed } from './automix/loopMix';
import {
  MIN_GRID_CONFIDENCE,
  foldRate,
  gridOf,
  phraseAtOrBefore,
  plannedBars,
  scheduleCrossfade,
  scheduleTransition,
  stretchAllowed,
  quantizedStartDelayMs,
  type TransitionPlan
} from './transition';

export interface QueuedTrack {
  videoId: string;
  title: string;
  author: string;
}

export type AutoDJState = 'idle' | 'playing' | 'scheduled';

/**
 * What the app does at the end of a track. Both transitions are off by default;
 * 'crossfade' is the plain 0–20 s fade everyone knows, 'automix' is the
 * beat-matched blend.
 */
export type TransitionMode = 'off' | 'crossfade' | 'automix';

const PRELOAD_WINDOW_SEC = 45;
const SCHEDULE_WINDOW_SEC = 10;
const EMERGENCY_REMAINING_SEC = 8;

export interface AutoDJSnapshot {
  state: AutoDJState;
  currentKey: string | null;
  nextKey: string | null;
  nextLoaded: boolean;
  style: string | null;
  startsInSec: number | null;
}

/**
 * The auto-mix loop: analyses the playing and next tracks, preloads the
 * queue's next track onto the idle deck as mix-out approaches, and schedules
 * the transition by ramping element volumes. The 1 s tick only decides; the
 * rAF crossfade executes.
 */
export class AutoDJ {
  transitionBars = 12;
  mode: TransitionMode = 'off';
  crossfadeSec = 6;
  /** While a blend runs, the store ignores element pause/play/ended events. */
  holdOn = false;

  private state: AutoDJState = 'idle';
  private currentKey: string | null = null;
  private nextKey: string | null = null;
  private nextLoadedKey: string | null = null;
  private plan: TransitionPlan | null = null;
  private blend: { from: HTMLAudioElement; to: HTMLAudioElement; handedOff: boolean } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private loadToken = 0;
  private window: { startSec: number; endSec: number } | null = null;
  private loopBed: LoopBed | null = null;
  private armTimer: ReturnType<typeof setTimeout> | null = null;
  private arming = false;
  private startsAt: number | null = null;

  constructor(
    private host: {
      current: () => QueuedTrack | null;
      next: () => QueuedTrack | null;
      loadBack: (videoId: string) => Promise<boolean>;
      handoff: () => void;
      finished: () => void;
      forceNext: () => void;
    },
    private onUpdate: (snap: AutoDJSnapshot) => void = () => {}
  ) {}

  get snapshot(): AutoDJSnapshot {
    return {
      state: this.state,
      currentKey: this.currentKey,
      nextKey: this.nextKey,
      nextLoaded: this.nextKey !== null && this.nextLoadedKey === this.nextKey,
      style: this.plan?.style ?? null,
      startsInSec: this.startsAt ?? this.plan
        ? Math.max(0, ((this.startsAt ?? this.plan!.t0) - Date.now()) / 1000)
        : null
    };
  }

  /** True while a blend is armed or running. */
  get mixing(): boolean {
    return this.arming || this.state === 'scheduled';
  }

  /** The Settings switch: changing it ends anything already armed. */
  configure(mode: TransitionMode, crossfadeSec: number): void {
    const clamped = Math.max(0, Math.min(20, Math.round(crossfadeSec)));
    const changed = mode !== this.mode || clamped !== this.crossfadeSec;
    this.mode = mode;
    this.crossfadeSec = clamped;
    if (changed && (this.mixing || this.blend)) this.cancel();
  }

  start(): void {
    if (this.state === 'idle') this.state = 'playing';
    this.timer ??= setInterval(() => void this.tick(), 1000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.cancel();
    this.state = 'idle';
  }

  /** Pause both decks and abandon any blend before handling a user pause. */
  pause(): void {
    const blend = this.blend;
    this.stop();
    blend?.from.pause();
    blend?.to.pause();
  }

  cancel(): void {
    this.loadToken++;
    if (this.armTimer) clearTimeout(this.armTimer);
    this.armTimer = null;
    this.arming = false;
    this.startsAt = null;
    this.plan?.cancel();
    this.loopBed?.stop();
    this.loopBed = null;
    if (this.blend) {
      // Keep the deck that owns playback, stop and silence the other one.
      const keep = deckFor(this.blend.handedOff ? this.blend.to : this.blend.from);
      const drop = deckFor(this.blend.handedOff ? this.blend.from : this.blend.to);
      if (keep) setMixVolume(keep, 1);
      if (drop) setMixVolume(drop, 0);
      drop?.el.pause();
      if (keep) keep.el.playbackRate = 1;
      if (drop) drop.el.playbackRate = 1;
      keep?.eq?.reset();
      keep?.sweep?.reset();
      drop?.eq?.reset();
      drop?.sweep?.reset();
    }
    this.blend = null;
    this.plan = null;
    this.nextKey = null;
    this.nextLoadedKey = null;
    this.window = null;
    this.holdOn = false;
    if (this.state === 'scheduled') this.state = 'playing';
  }

  forceHandoff(): boolean {
    if (!this.blend || this.blend.handedOff) return false;
    this.blend.handedOff = true;
    this.host.handoff();
    return true;
  }

  private currentAnalysis(): TrackAnalysis | null {
    return this.currentKey ? analysisOf(this.currentKey) : null;
  }

  private nextAnalysis(): TrackAnalysis | null {
    return this.nextKey ? analysisOf(this.nextKey) : null;
  }

  private frontEl(): HTMLAudioElement {
    return frontDeck().el;
  }

  private backEl(): HTMLAudioElement {
    return backDeck().el;
  }

  private async tick(): Promise<void> {
    if (this.ticking || this.state === 'idle' || this.arming) return;
    // both transitions ship off; with neither armed this loop must stay silent
    if (this.mode === 'off') return;
    this.ticking = true;
    try {
      if (this.state === 'scheduled') {
        const plan = this.plan;
        const blend = this.blend;
        if (!plan || !blend) {
          // a half-built schedule would otherwise pin the player in this branch
          this.cancel();
          return;
        }
        if (!blend.handedOff && Date.now() >= plan.t0 + plan.durationMs / 2) {
          blend.handedOff = true;
          this.host.handoff();
        }
        if (Date.now() > plan.t0 + plan.durationMs + 500) this.completeTransition();
        return;
      }

      const playing = this.host.current();
      const frontEl = this.frontEl();
      if (!playing || !isFront(frontEl) || frontEl.paused) return;
      if (playing.videoId !== this.currentKey) {
        this.currentKey = playing.videoId;
        this.nextKey = null;
        this.nextLoadedKey = null;
        this.window = null;
      }
      const queued = this.host.next();
      if (!queued) {
        this.nextKey = null;
        this.window = null;
        return;
      }
      if (queued.videoId !== this.nextKey) {
        this.nextKey = queued.videoId;
        this.nextLoadedKey = null;
      }
      const remaining = frontEl.duration && Number.isFinite(frontEl.duration)
        ? frontEl.duration - frontEl.currentTime
        : Infinity;

      // Crossfade mode: no analysis, no grid — load the next track in time and
      // fade equal-power over N seconds.
      if (this.mode === 'crossfade') {
        const lead = Math.max(SCHEDULE_WINDOW_SEC, this.crossfadeSec + 2);
        if (this.nextLoadedKey !== this.nextKey && remaining < lead) await this.loadNext(this.nextKey);
        if (this.nextLoadedKey === this.nextKey && remaining <= this.crossfadeSec + 0.1) this.crossfadeNow();
        return;
      }

      void ensureAnalysis({ videoId: playing.videoId, title: playing.title, author: playing.author });
      void ensureAnalysis({ videoId: queued.videoId, title: queued.title, author: queued.author });

      const cur = this.currentAnalysis();
      const bothReady = cur !== null && this.nextAnalysis() !== null;

      // mix-out point from the playing track's analysis
      let mixOutSec: number | null = null;
      if (cur) {
        const grid = cur.bpm && cur.beatSec
          ? { barSec: cur.beatSec * 4, first: cur.firstBeatSec ?? 0 }
          : null;
        const next = this.nextAnalysis();
        const bars = next ? plannedBars(this.transitionBars, cur, next) : 4;
        const blendSec = grid && cur.beatSec
          ? bars * 4 * cur.beatSec
          : 12;
        const outro = cur.outroStartSec ?? cur.durationSec;
        const target = grid
          ? Math.max(0, outro - blendSec)
          : Math.max(0, (cur.outroStartSec ?? cur.durationSec) - 12);
        mixOutSec = grid ? phraseAtOrBefore(grid, target) : target;
        this.window = { startSec: mixOutSec, endSec: mixOutSec + blendSec };
      } else {
        this.window = null;
      }

      // Preload ahead of the mix-out point, not just the last 45 s: a track
      // whose outro starts early would otherwise reach its blend window with an
      // empty back deck and fall through to the emergency cut.
      const preloading = this.window
        ? frontEl.currentTime >= this.window.startSec - PRELOAD_WINDOW_SEC
        : remaining < PRELOAD_WINDOW_SEC;
      if (this.nextKey && this.nextLoadedKey !== this.nextKey && preloading) {
        await this.loadNext(this.nextKey);
      }

      const ready = this.nextKey !== null && this.nextLoadedKey === this.nextKey;
      // Start the blend when the *analysed* mix-out point is reached, not when
      // the file is 10 s from ending. `window` used to be computed and never
      // read, so a track with a 25 s outro was blended at its last 10 s and the
      // intro/outro analysis — the whole point — was discarded.
      const atMixOut = this.window !== null && frontEl.currentTime >= this.window.startSec;
      const nearEnd = remaining < SCHEDULE_WINDOW_SEC;
      if (ready && bothReady && (atMixOut || nearEnd)) {
        this.armBlend(cur!, this.nextAnalysis()!, false);
      } else if (ready && remaining < EMERGENCY_REMAINING_SEC) {
        this.armBlend(cur ?? stubAnalysis(queued, frontEl.duration || 30), this.nextAnalysis() ?? stubAnalysis(queued, frontEl.duration || 30), true);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async loadNext(videoId: string): Promise<void> {
    const token = ++this.loadToken;
    const ok = await this.host.loadBack(videoId);
    if (token !== this.loadToken) return;
    if (ok) this.nextLoadedKey = videoId;
    else this.nextKey = null;
  }

  /** Arm on the next outgoing beat instead of firing on the coarse 1 s tick. */
  private armBlend(from: TrackAnalysis, to: TrackAnalysis, forceNow: boolean): void {
    if (this.arming) return;
    const fromGrid = gridOf(from);
    const toGrid = gridOf(to);
    const grid = !forceNow &&
      fromGrid && toGrid &&
      from.gridConfidence >= MIN_GRID_CONFIDENCE &&
      to.gridConfidence >= MIN_GRID_CONFIDENCE &&
      stretchAllowed(foldRate(fromGrid.bpm, toGrid.bpm))
      ? fromGrid
      : null;
    const delayMs = grid ? quantizedStartDelayMs(grid, this.frontEl().currentTime) : 0;
    this.arming = true;
    this.holdOn = true;
    this.startsAt = Date.now() + delayMs;
    this.armTimer = setTimeout(() => {
      this.armTimer = null;
      this.arming = false;
      this.startsAt = null;
      try {
        this.scheduleBlend(from, to, forceNow);
      } catch (err) {
        // holdOn is true while a blend is armed, and the store ignores every
        // element event in that window — a throw here would freeze the player:
        // no pause, no "ended", no advance. Release it on any failure.
        console.error('[wavy] blend schedule failed:', String(err).slice(0, 120));
        this.holdOn = false;
        this.state = 'playing';
        this.currentKey = null;
      }
    }, delayMs);
  }

  /** The Crossfade mode's whole schedule: one equal-power fade of N seconds. */
  private crossfadeNow(): void {
    const queued = this.host.next();
    if (!this.nextKey || queued?.videoId !== this.nextKey) {
      this.holdOn = false;
      this.state = 'playing';
      this.currentKey = null;
      return;
    }
    try {
      const fromEl = this.frontEl();
      const toEl = this.backEl();
      const plan = scheduleCrossfade({ fromEl, toEl, seconds: this.crossfadeSec });
      this.plan = plan;
      this.blend = { from: fromEl, to: toEl, handedOff: false };
      this.state = 'scheduled';
      this.holdOn = true;
    } catch (err) {
      // the store ignores element events while holdOn is set; never leave it on
      console.error('[wavy] crossfade schedule failed:', String(err).slice(0, 120));
      this.holdOn = false;
      this.state = 'playing';
      this.currentKey = null;
    }
  }

  private scheduleBlend(from: TrackAnalysis, to: TrackAnalysis, forceNow = false): void {
    const queued = this.host.next();
    if (!this.nextKey || queued?.videoId !== this.nextKey) {
      // the queue moved while we waited for the beat, so no blend will run: the
      // hold that armed it must be released or the player ignores every element
      // event from here on (no pause, no "ended", no advance)
      this.holdOn = false;
      this.state = 'playing';
      this.currentKey = null;
      return;
    }
    const fromEl = this.frontEl();
    const toEl = this.backEl();

    const plan = scheduleTransition({
      fromEl,
      toEl,
      fromAnalysis: from,
      toAnalysis: to,
      bars: this.transitionBars
    });
    this.plan = plan;
    this.blend = { from: fromEl, to: toEl, handedOff: false };
    this.state = 'scheduled';
    this.holdOn = true;
    // An emergency blend starts late, so the outgoing file may end first; a
    // loop of its last phrase keeps music under the join. Best effort only.
    if (forceNow) void this.coverTrackEnd();
  }

  private async coverTrackEnd(): Promise<void> {
    const blend = this.blend;
    const plan = this.plan;
    if (!blend || !plan) return;
    const deck = deckFor(blend.from);
    if (!deck) return;
    const untilCtx = nowSec() + (plan.t0 + plan.durationMs - Date.now()) / 1000;
    const bed = await startLoopBed({ fromDeck: deck, untilCtx });
    if (!bed) return;
    // the blend may have been cancelled or finished while the bytes loaded
    if (this.blend !== blend) {
      bed.stop();
      return;
    }
    this.loopBed = bed;
  }

  private completeTransition(): void {
    const blend = this.blend;
    this.plan?.cancel();
    this.loopBed?.stop();
    this.loopBed = null;
    if (blend) {
      if (!blend.handedOff) this.host.handoff();
      blend.from.pause();
      // both decks are back at their own tempo for the next pair
      blend.from.playbackRate = 1;
      blend.to.playbackRate = 1;
      // route through the deck's mix volume (user volume × mix), never the raw
      // element volume — that pinned the element at 1 and ignored the slider
      const toDeck = deckFor(blend.to);
      const fromDeck = deckFor(blend.from);
      if (toDeck) setMixVolume(toDeck, 1);
      if (fromDeck) setMixVolume(fromDeck, 0);
      this.host.finished();
    }
    this.blend = null;
    this.plan = null;
    this.window = null;
    this.holdOn = false;
    this.currentKey = this.nextKey;
    this.nextKey = null;
    this.nextLoadedKey = null;
    this.state = 'playing';
  }
}

function stubAnalysis(t: QueuedTrack, durationSec: number): TrackAnalysis {
  return {
    videoId: t.videoId,
    durationSec,
    bpm: null,
    beatSec: null,
    firstBeatSec: null,
    gridConfidence: 0,
    camelot: null,
    keyName: null,
    keyConfidence: 0,
    energy: 0.5,
    energyCurve: [],
    introEndSec: 0,
    outroStartSec: durationSec
  };
}

