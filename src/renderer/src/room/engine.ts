/*
 * Listen together: a room is a six-character code and a public signaling
 * relay, nothing more. Audio never crosses the wire — every device streams
 * the same YouTube video itself, which is what keeps the room free to host
 * and identical in quality for all four listeners.
 *
 * The host is authoritative: it stamps a playhead and a queue on its own
 * clock every couple of seconds, answers hello/control/ping, and guests
 * follow. Host election is the lowest user id in the room, so when the host
 * closes the window the next peer takes over without a vote.
 */

import { create } from 'zustand';
import { joinRoom } from 'trystero';
import type { TransitionMode } from '../audio/autodj';
import { audio, backDeck } from '../audio/decks';
import { setRoomGate, setRoomSourceLock, useStore, type PlaybackIntent } from '../store';
import { formatRoomCode, generateRoomCode, isRoomCode, normalizeRoomCode, roomPassword } from './code';
import { setRoomPresence } from '../presenceBridge';
import { clockOffset, clockRtt, pushSample, toLocal, type PingSample } from './clock';
import { driftCorrection, electHost, expectedPosition, joinSeekTarget } from './playhead';
import {
  HOST_GRACE_MS,
  MAX_LISTENERS,
  MAX_QUEUE,
  PING_INTERVAL_MS,
  ROOM_APP_ID,
  STATE_HEARTBEAT_MS,
  SYNC_INTERVAL_MS,
  fromRoomTrack,
  parseRoomMessage,
  queueKey,
  toRoomTrack,
  type ControlIntent,
  type RoomMessage,
  type RoomSnapshot,
} from './protocol';

export type RoomPhase = 'idle' | 'connecting' | 'live' | 'error';
export type RoomRole = 'host' | 'guest' | null;

export interface RoomMember {
  userId: string;
  name: string;
  self: boolean;
  host: boolean;
}

interface RoomUiStore {
  open: boolean;
  phase: RoomPhase;
  role: RoomRole;
  code: string;
  hostUserId: string | null;
  members: RoomMember[];
  /** one-way estimate from the fastest round trips, in ms */
  latency: number | null;
  /** signed playhead error, in ms: positive means this device is ahead */
  drift: number | null;
  error: string | null;
  copied: boolean;
  setOpen: (open: boolean) => void;
  create: () => Promise<void>;
  join: (code: string) => Promise<void>;
  leave: () => Promise<void>;
  reset: () => void;
  copyCode: () => Promise<void>;
}

type RoomLike = Awaited<ReturnType<typeof joinRoom>>;
type ProfileState = {
  get: (id?: string) => { name: string };
  set: (next: { name: string }) => Promise<void>;
  onChange: (handler: () => unknown) => () => void;
};

let room: RoomLike | null = null;
let profile: ProfileState | null = null;
let sendMessage: ((data: RoomMessage, target?: string) => void) | null = null;

let selfUserId = '';
let selfName = 'Listener';
let hostUserId: string | null = null;
let role: RoomRole = null;

const names = new Map<string, string>();
let clockSamples: PingSample[] = [];
let offset: number | null = null;
let latest: RoomSnapshot | null = null;
let hostRev = 0;
let lastSentQueueKey = '';

let pendingSnapshot: RoomSnapshot | null = null;
let applying = false;
let autoplayBlocked = false;

let publishTimer: ReturnType<typeof setTimeout> | undefined;
let connectTimer: ReturnType<typeof setTimeout> | undefined;
let joinTimer: ReturnType<typeof setTimeout> | undefined;
let promoteTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let driftTimer: ReturnType<typeof setInterval> | undefined;
let unsubscribeStore: (() => void) | null = null;
let prevTransition: TransitionMode | null = null;
let needQueue = false;

function clampTime(t: number): number {
  return Number.isFinite(t) ? Math.max(0, Math.min(86_400, t)) : 0;
}

function clearTimer(value: ReturnType<typeof setTimeout> | undefined) {
  if (value !== undefined) clearTimeout(value);
}

function clearIntervalTimer(value: ReturnType<typeof setInterval> | undefined) {
  if (value !== undefined) clearInterval(value);
}

/* ------------------------------------------------------------------ roster */

function displayName(userId: string): string {
  if (userId === selfUserId) return selfName;
  try {
    const state = profile?.get(userId);
    if (state && typeof state.name === 'string' && state.name) return state.name.slice(0, 24);
  } catch {
    // the peer may have left between the roster read and the state read
  }
  return names.get(userId) ?? 'Listener';
}

function refreshMembers() {
  if (!room || !selfUserId) return;
  const list: RoomMember[] = [];
  if (role === 'host') {
    list.push({ userId: selfUserId, name: selfName, self: true, host: true });
  }
  const users = room.getUsers();
  for (const userId of Object.keys(users)) {
    if (userId === selfUserId) continue;
    list.push({ userId, name: displayName(userId), self: false, host: userId === hostUserId });
  }
  if (role !== 'host') {
    list.push({ userId: selfUserId, name: selfName, self: true, host: false });
  }
  list.sort(
    (a, b) => Number(b.host) - Number(a.host) || Number(b.self) - Number(a.self) || a.name.localeCompare(b.name),
  );
  useRoom.setState({ members: list, hostUserId });
}

function memberIds(): string[] {
  const ids = new Set<string>();
  if (selfUserId) ids.add(selfUserId);
  if (room) for (const id of Object.keys(room.getUsers())) ids.add(id);
  return [...ids];
}

/* ------------------------------------------------------------------ policy */

/**
 * Rooms are pinned to the shared lossy stream. The transition is turned off
 * first (while the setters still work), then the source is locked: from here
 * until leave, loading asks YouTube for the same master everyone else has and
 * the Settings dropdown cannot move the room out from under itself.
 */
function applyRoomPolicy(reloadLossless: boolean) {
  if (prevTransition === null) {
    const current = useStore.getState().transitionMode;
    prevTransition = current;
    if (current !== 'off') useStore.getState().setTransitionMode('off');
  }
  setRoomSourceLock(true);
  if (reloadLossless && !useStore.getState().loading) {
    const quality = useStore.getState().quality;
    if (quality?.kind === 'lossless') void useStore.getState().roomReload();
  }
}

function restorePolicy() {
  setRoomSourceLock(false);
  if (prevTransition !== null) {
    useStore.getState().setTransitionMode(prevTransition);
    prevTransition = null;
  }
  audio.playbackRate = 1;
}

/* --------------------------------------------------------------- host side */

function buildSnapshot(includeQueue: boolean): RoomSnapshot | null {
  if (!room || role !== 'host' || !selfUserId) return null;
  const s = useStore.getState();
  const current = s.queue[s.index] ?? null;
  const key = queueKey(s.queue);
  const snapshot: RoomSnapshot = {
    v: 1,
    hostUserId: selfUserId,
    at: Date.now(),
    position: clampTime(audio.currentTime),
    playing: !audio.paused && !audio.ended && Boolean(current),
    index: current ? s.index : -1,
    track: current ? toRoomTrack(current) : null,
    queueKey: key,
    rev: ++hostRev,
  };
  if (includeQueue || key !== lastSentQueueKey) {
    snapshot.queue = s.queue.map(toRoomTrack);
    lastSentQueueKey = key;
  }
  if (s.queueSource) snapshot.queueSource = s.queueSource.slice(0, 40);
  return snapshot;
}

function publishState(includeQueue = false) {
  if (role !== 'host' || !sendMessage) return;
  const snapshot = buildSnapshot(includeQueue || needQueue);
  needQueue = false;
  if (!snapshot) return;
  sendMessage({ t: 'state', v: 1, snapshot });
}

function schedulePublish() {
  if (role !== 'host' || publishTimer !== undefined) return;
  publishTimer = setTimeout(() => {
    publishTimer = undefined;
    publishState();
  }, 120);
}

function sendWelcome(userId: string) {
  if (role !== 'host' || !sendMessage) return;
  const snapshot = buildSnapshot(true);
  sendMessage({ t: 'welcome', v: 1, name: selfName, snapshot }, userId);
}

type StoreState = ReturnType<typeof useStore.getState>;

function onStoreChange(state: StoreState, prev: StoreState) {
  if (role !== 'host') return;
  const key = queueKey(state.queue);
  const previousKey = queueKey(prev.queue);
  const trackId = state.queue[state.index]?.videoId ?? null;
  const previousId = prev.queue[prev.index]?.videoId ?? null;
  if (key !== previousKey) needQueue = true;
  if (key !== previousKey || trackId !== previousId || state.index !== prev.index || state.playing !== prev.playing) {
    schedulePublish();
  }
}

function startHostLoops() {
  stopHostLoops();
  unsubscribeStore = useStore.subscribe(onStoreChange);
  audio.addEventListener('seeked', onHostSeeked);
  backDeck().el.addEventListener('seeked', onHostSeeked);
  heartbeatTimer = setInterval(() => publishState(), STATE_HEARTBEAT_MS);
}

function onHostSeeked() {
  schedulePublish();
}

function stopHostLoops() {
  clearIntervalTimer(heartbeatTimer);
  heartbeatTimer = undefined;
  clearTimer(publishTimer);
  publishTimer = undefined;
  unsubscribeStore?.();
  unsubscribeStore = null;
  audio.removeEventListener('seeked', onHostSeeked);
  backDeck().el.removeEventListener('seeked', onHostSeeked);
}

async function becomeHost() {
  if (!room || !selfUserId) return;
  stopGuestLoops();
  role = 'host';
  hostUserId = selfUserId;
  autoplayBlocked = false;
  applyRoomPolicy(true);
  startHostLoops();
  refreshMembers();
  useRoom.setState({ role: 'host', hostUserId: selfUserId, phase: 'live', error: null });
  publishState(true);
}

/* -------------------------------------------------------------- guest side */

function stopGuestLoops() {
  clearIntervalTimer(pingTimer);
  pingTimer = undefined;
  clearIntervalTimer(driftTimer);
  driftTimer = undefined;
}

function pingHost() {
  if (role !== 'guest' || !hostUserId || !sendMessage) return;
  sendMessage({ t: 'ping', v: 1, sentAt: Date.now() }, hostUserId);
}

function onPong(msg: { sentAt: number; hostAt: number }, fromUserId: string) {
  if (role !== 'guest' || !hostUserId || fromUserId !== hostUserId) return;
  const now = Date.now();
  if (msg.sentAt < 0 || msg.sentAt > now + 600) return;
  clockSamples = pushSample(clockSamples, { sentAt: msg.sentAt, receivedAt: now, hostAt: msg.hostAt });
  const next = clockOffset(clockSamples);
  if (next !== null) offset = next;
  const rtt = clockRtt(clockSamples);
  useRoom.setState({ latency: rtt === null ? null : Math.round(rtt) });
}

function startGuestLoops(hostId: string) {
  const changed = hostUserId !== hostId;
  hostUserId = hostId;
  role = 'guest';
  useRoom.setState({ role: 'guest', hostUserId: hostId, phase: 'live', error: null });
  if (changed) {
    clockSamples = [];
    offset = null;
    useRoom.setState({ latency: null, drift: null });
  }
  if (pingTimer === undefined) {
    pingHost();
    pingTimer = setInterval(pingHost, PING_INTERVAL_MS);
  }
  if (driftTimer === undefined) driftTimer = setInterval(guestTick, SYNC_INTERVAL_MS);
  refreshMembers();
}

async function ensureOffset(timeoutMs = 1500): Promise<number | null> {
  if (offset !== null || role !== 'guest') return offset;
  pingHost();
  const deadline = Date.now() + timeoutMs;
  while (offset === null && role === 'guest' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return offset;
}

function guestTick() {
  if (role !== 'guest' || !latest?.track || offset === null) return;
  if (!audio.src || audio.readyState < 1 || audio.seeking) return;
  const expected = latest.playing
    ? expectedPosition({ pos: latest.position, at: toLocal(latest.at, offset) }, Date.now())
    : Math.max(0, latest.position);
  const actual = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  const correction = driftCorrection(actual, expected);
  useRoom.setState({ drift: Math.round(correction.delta * 1000) });
  if (correction.seekTo !== null) {
    try {
      audio.currentTime = correction.seekTo;
    } catch {
      // metadata is not ready yet; the next beat tries again
    }
    audio.playbackRate = 1;
  } else if (!audio.paused) {
    audio.playbackRate = correction.rate;
  } else {
    audio.playbackRate = 1;
  }
}

async function applySnapshot(snapshot: RoomSnapshot) {
  if (!room) return;
  latest = snapshot;
  const current = useStore.getState();
  if (!snapshot.track) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    useStore.setState({
      queue: [],
      index: -1,
      playing: false,
      loading: false,
      time: 0,
      duration: 0,
      quality: undefined,
      qualityUpgrading: false,
      error: undefined,
    });
    return;
  }

  const remoteQueue = snapshot.queue ? snapshot.queue.map(fromRoomTrack) : null;
  const localTrack = current.queue[current.index];
  const sameTrack = localTrack?.videoId === snapshot.track.videoId && Boolean(audio.src);
  const queueMoved = remoteQueue && remoteQueue.length > 0 && queueKey(remoteQueue) !== queueKey(current.queue);

  let justLoaded = false;
  if (!sameTrack || queueMoved) {
    const queue = remoteQueue && remoteQueue.length ? remoteQueue : [fromRoomTrack(snapshot.track)];
    const index = remoteQueue && remoteQueue.length ? Math.max(0, Math.min(snapshot.index, queue.length - 1)) : 0;
    await useStore.getState().roomOpen(queue, index, false);
    justLoaded = true;
  } else if (current.quality?.kind === 'lossless') {
    await useStore.getState().roomReload();
    justLoaded = true;
  }

  if (!room) return;
  if (snapshot.playing) await ensureOffset();
  const target = snapshot.playing
    ? joinSeekTarget({ pos: snapshot.position, at: snapshot.at }, Date.now(), offset ?? 0)
    : Math.max(0, snapshot.position);
  if (audio.readyState >= 1) {
    if (!snapshot.playing || justLoaded) {
      try {
        audio.currentTime = target;
      } catch {
        // metadata is not ready yet; the next beat tries again
      }
    } else if (!audio.seeking) {
      // Heartbeats are not seek instructions: let the drift loop nudge a
      // few milliseconds instead of punching a hole in every 2.5 s. Never
      // stack another seek on a stream that is still settling from the last.
      const correction = driftCorrection(audio.currentTime, target);
      useRoom.setState({ drift: Math.round(correction.delta * 1000) });
      if (correction.seekTo !== null) {
        try {
          audio.currentTime = correction.seekTo;
        } catch {
          // the element will snap on the next beat once metadata is in
        }
      }
    }
  }
  if (snapshot.playing) {
    try {
      await audio.play();
      autoplayBlocked = false;
    } catch {
      autoplayBlocked = true;
      useStore.setState({ playing: false });
      useRoom.setState({ error: 'Playback was blocked — press play to listen along.' });
    }
  } else {
    audio.pause();
    useStore.setState({ playing: false, loading: false, time: target });
  }
}

function enqueueSnapshot(snapshot: RoomSnapshot) {
  pendingSnapshot = snapshot;
  if (applying) return;
  applying = true;
  void (async () => {
    while (pendingSnapshot && room) {
      const next = pendingSnapshot;
      pendingSnapshot = null;
      try {
        await applySnapshot(next);
      } catch (err) {
        console.warn('[wavy room] snapshot apply failed:', err);
      }
    }
    applying = false;
  })();
}

function resetClock() {
  clockSamples = [];
  offset = null;
  useRoom.setState({ latency: null, drift: null });
}

function schedulePromotion() {
  clearTimer(promoteTimer);
  promoteTimer = setTimeout(() => {
    promoteTimer = undefined;
    if (!room || role === 'host') return;
    const winner = electHost(memberIds());
    if (!winner) return;
    if (winner === selfUserId) {
      void becomeHost();
    } else if (hostUserId === winner) {
      // the winner is already driving; its next state will land
    } else {
      schedulePromotion();
    }
  }, HOST_GRACE_MS);
}

/* ----------------------------------------------------------------- control */

function sendIntent(intent: ControlIntent) {
  if (!sendMessage) return;
  sendMessage({ t: 'control', v: 1, intent });
}

function applyIntent(intent: ControlIntent) {
  if (role !== 'host') return;
  const store = useStore.getState();
  switch (intent.kind) {
    case 'toggle':
      store.toggle();
      break;
    case 'next':
      store.next();
      break;
    case 'prev':
      store.prev();
      break;
    case 'seek':
      store.seek(intent.time);
      break;
    case 'playAt':
      store.playFromQueue(intent.index);
      break;
    case 'play': {
      const queue = intent.queue.map(fromRoomTrack);
      if (!queue.length) return;
      store.play(queue, Math.max(0, Math.min(intent.index, queue.length - 1)), 'Listen together');
      break;
    }
  }
}

function gateIntent(intent: PlaybackIntent): boolean {
  if (!room || role === 'host') return false;
  if (role === null) return true;
  if (autoplayBlocked && intent.kind === 'toggle') {
    autoplayBlocked = false;
    useRoom.setState({ error: null });
    // Playback was blocked before the first beat landed. Resume from the
    // room's playhead rather than from zero, so the first press does not
    // drop the listener a minute behind everyone else.
    if (latest?.playing && offset !== null && audio.readyState >= 1) {
      try {
        audio.currentTime = joinSeekTarget({ pos: latest.position, at: latest.at }, Date.now(), offset);
      } catch {
        // the drift loop will catch it once metadata is ready
      }
    }
    void audio.play().catch(() => undefined);
    return true;
  }
  switch (intent.kind) {
    case 'play':
      sendIntent({ kind: 'play', queue: intent.queue.slice(0, MAX_QUEUE).map(toRoomTrack), index: intent.index });
      return true;
    case 'playAt':
      sendIntent({ kind: 'playAt', index: intent.index });
      return true;
    case 'toggle':
      sendIntent({ kind: 'toggle' });
      return true;
    case 'next':
      sendIntent({ kind: 'next' });
      return true;
    case 'prev':
      sendIntent({ kind: 'prev' });
      return true;
    case 'seek':
      sendIntent({ kind: 'seek', time: clampTime(intent.time) });
      return true;
  }
}

/* ----------------------------------------------------------------- messages */

function handleMessage(raw: unknown, fromUserId: string) {
  if (!room) return;
  const msg = parseRoomMessage(raw);
  if (!msg) return;

  switch (msg.t) {
    case 'hello': {
      names.set(fromUserId, msg.name || names.get(fromUserId) || 'Listener');
      refreshMembers();
      if (role === 'host') sendWelcome(fromUserId);
      else if (sendMessage) sendMessage({ t: 'profile', v: 1, name: selfName }, fromUserId);
      break;
    }
    case 'welcome': {
      if (role === 'host') return;
      names.set(fromUserId, msg.name || 'Listener');
      if (msg.snapshot) {
        applyRoomPolicy(false);
        startGuestLoops(fromUserId);
        enqueueSnapshot(msg.snapshot);
      } else {
        applyRoomPolicy(false);
        startGuestLoops(fromUserId);
      }
      break;
    }
    case 'profile':
      names.set(fromUserId, msg.name || 'Listener');
      refreshMembers();
      break;
    case 'state': {
      if (role === 'host') {
        if (msg.snapshot.hostUserId === selfUserId) return;
        if (msg.snapshot.hostUserId < selfUserId) {
          // two hosts from the same code: the lower id keeps the chair
          stopHostLoops();
          role = null;
          startGuestLoops(msg.snapshot.hostUserId);
          applyRoomPolicy(false);
          enqueueSnapshot(msg.snapshot);
        }
        return;
      }
      applyRoomPolicy(false);
      startGuestLoops(msg.snapshot.hostUserId);
      enqueueSnapshot(msg.snapshot);
      break;
    }
    case 'control':
      applyIntent(msg.intent);
      break;
    case 'ping':
      if (role === 'host' && sendMessage)
        sendMessage({ t: 'pong', v: 1, sentAt: msg.sentAt, hostAt: Date.now() }, fromUserId);
      break;
    case 'pong':
      onPong(msg, fromUserId);
      break;
    case 'resync':
      if (role === 'host') sendWelcome(fromUserId);
      break;
    case 'bye':
      names.delete(fromUserId);
      refreshMembers();
      if (fromUserId === hostUserId) {
        hostUserId = null;
        stopGuestLoops();
        schedulePromotion();
      }
      break;
  }
}

/* ---------------------------------------------------------------- lifecycle */

function installRoomErrorHandler(r: RoomLike) {
  r.onError((err) => {
    if (err.code === 'room-full') {
      void failRoom('That room already has four listeners — the limit is four.');
      return;
    }
    if (err.code === 'relay-failed') {
      void failRoom('Couldn’t reach the listening relays. Check your connection and try again.');
      return;
    }
    if (err.code === 'peer-connect-failed') return; // one pair, not the room
    console.warn('[wavy room]', err.code, err.message);
  });
}

async function openRoom(mode: 'create' | 'join', input?: string) {
  if (room) await leaveRoom();
  const wanted = mode === 'create' ? generateRoomCode() : normalizeRoomCode(input ?? '');
  if (!isRoomCode(wanted)) {
    useRoom.setState({ phase: 'error', error: 'A room code is six letters or numbers.', code: '' });
    return;
  }
  selfName = useStore.getState().auth.account?.name?.trim().slice(0, 24) || 'Listener';
  names.clear();
  hostUserId = null;
  role = mode === 'create' ? 'host' : null;
  latest = null;
  pendingSnapshot = null;
  applying = false;
  hostRev = 0;
  lastSentQueueKey = '';
  useRoom.setState({
    phase: 'connecting',
    role: mode === 'create' ? 'host' : null,
    code: wanted,
    hostUserId: null,
    members: [],
    latency: null,
    drift: null,
    error: null,
    copied: false,
  });

  try {
    const r = await joinRoom(
      {
        appId: ROOM_APP_ID,
        password: roomPassword(wanted),
        maxUsers: MAX_LISTENERS,
        relayConfig: { warnOnRelayFailure: false },
      },
      `wavy-room-${wanted}`,
    );
    room = r;
    installRoomErrorHandler(r);

    connectTimer = setTimeout(() => {
      if (role === null && useRoom.getState().phase === 'connecting') {
        void failRoom('Couldn’t reach the listening relays. Check your connection and try again.');
      }
    }, 20_000);

    const self = await r.getSelf();
    selfUserId = self.userId;
    names.set(selfUserId, selfName);

    const action = r.makeAction<RoomMessage>('room');
    sendMessage = (data, target) => {
      if (!room) return;
      void action.send(data, target ? { target } : undefined).catch(() => undefined);
    };
    action.onMessage((data, context) => handleMessage(data, context.userId));

    profile = r.makeUserState<{ name: string }>('profile', { name: selfName });
    void profile.set({ name: selfName }).catch(() => undefined);
    profile.onChange(() => refreshMembers());

    r.onUserJoin(({ userId }) => {
      if (userId === selfUserId) return;
      refreshMembers();
      if (role === 'host') sendWelcome(userId);
      sendMessage?.({ t: 'hello', v: 1, name: selfName }, userId);
    });
    r.onUserLeave(({ userId }) => {
      names.delete(userId);
      if (role === 'host') {
        refreshMembers();
        needQueue = true;
        schedulePublish();
        return;
      }
      if (userId === hostUserId) {
        hostUserId = null;
        stopGuestLoops();
        resetClock();
        refreshMembers();
        useRoom.setState({ phase: 'connecting', role: 'guest' });
        schedulePromotion();
      } else {
        refreshMembers();
      }
    });

    await r.ready;
    if (!room || room !== r) return;
    clearTimer(connectTimer);
    connectTimer = undefined;

    if (mode === 'create') {
      await becomeHost();
    } else {
      refreshMembers();
      useRoom.setState({ phase: 'connecting', role: null });
      sendMessage({ t: 'hello', v: 1, name: selfName });
      joinTimer = setTimeout(
        () => {
          joinTimer = undefined;
          if (!room || role !== null) return;
          // An occupied room already has a host, even if its welcome has not
          // arrived yet. Never claim the chair just because our id sorts first:
          // follow the lowest other listener and wait for the host's state.
          const others = memberIds().filter((id) => id !== selfUserId);
          if (!others.length) void becomeHost();
          else {
            const candidate = electHost(others);
            if (candidate) startGuestLoops(candidate);
          }
        },
        HOST_GRACE_MS * 2 + 1500,
      );
    }
  } catch (err) {
    console.warn('[wavy room] join failed:', err);
    if (room) await failRoom('Couldn’t open the room. Check your connection and try again.');
  }
}

async function leaveRoom() {
  const r = room;
  clearTimeout(joinTimer);
  joinTimer = undefined;
  if (r && sendMessage) sendMessage({ t: 'bye', v: 1, name: selfName });
  await teardownRoom();
  useRoom.setState({
    open: false,
    phase: 'idle',
    role: null,
    code: '',
    hostUserId: null,
    members: [],
    latency: null,
    drift: null,
    error: null,
    copied: false,
  });
}

async function teardownRoom() {
  clearTimer(connectTimer);
  connectTimer = undefined;
  clearTimer(joinTimer);
  joinTimer = undefined;
  clearTimer(promoteTimer);
  promoteTimer = undefined;
  stopHostLoops();
  stopGuestLoops();
  setRoomGate(null);
  const r = room;
  room = null;
  profile = null;
  sendMessage = null;
  role = null;
  hostUserId = null;
  selfUserId = '';
  latest = null;
  pendingSnapshot = null;
  applying = false;
  autoplayBlocked = false;
  names.clear();
  resetClock();
  restorePolicy();
  if (r) {
    try {
      await r.leave();
    } catch {
      // the relay may already have dropped us; nothing left to close
    }
  }
}

async function failRoom(message: string) {
  await teardownRoom();
  useRoom.setState({
    phase: 'error',
    role: null,
    hostUserId: null,
    members: [],
    latency: null,
    drift: null,
    error: message,
  });
}

setRoomGate(gateIntent);

export const useRoom = create<RoomUiStore>()((set, get) => ({
  open: false,
  phase: 'idle',
  role: null,
  code: '',
  hostUserId: null,
  members: [],
  latency: null,
  drift: null,
  error: null,
  copied: false,

  setOpen: (open) => set({ open }),

  create: async () => {
    set({ open: true });
    await openRoom('create');
  },

  join: async (input) => {
    set({ open: true, error: null });
    await openRoom('join', input);
  },

  leave: async () => {
    await leaveRoom();
  },

  reset: () => {
    if (room) return;
    set({
      phase: 'idle',
      role: null,
      code: '',
      hostUserId: null,
      members: [],
      latency: null,
      drift: null,
      error: null,
      copied: false,
    });
  },

  copyCode: async () => {
    const value = get().code;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(formatRoomCode(value));
      set({ copied: true, error: null });
      setTimeout(() => set({ copied: false }), 1600);
    } catch {
      set({ error: 'Couldn’t copy the code — write it down instead.' });
    }
  },
}));

/* Discord Rich Presence mirrors: keep the bridge (read by the store's
 * presence reporter) in sync with the room, and honour “Join” clicks from a
 * friend's Discord profile by opening the same room or track here. */
useRoom.subscribe((s) => {
  setRoomPresence({
    code: s.code,
    live: s.phase === 'live',
    members: s.members.length
  });
});

(globalThis as { wavy?: Window['wavy'] }).wavy?.onDiscordJoin?.(({ secret }) => {
  if (secret.startsWith('wavy-room:')) {
    const code = normalizeRoomCode(secret.slice('wavy-room:'.length));
    if (code) void useRoom.getState().join(code);
  } else if (secret.startsWith('wavy-track:')) {
    const videoId = secret.slice('wavy-track:'.length).trim();
    if (videoId) useStore.getState().play([{ videoId, title: '', author: '' }], 0);
  }
});

/* A host that closes the window has no goodbye to send; a guest notices the
 * user disappearing and the election timer above takes it from there. */

export function roomStatusLine(): string {
  const state = useRoom.getState();
  if (state.phase === 'live') {
    if (state.role === 'host') return `Hosting room ${formatRoomCode(state.code)}`;
    return `Listening in room ${formatRoomCode(state.code)}`;
  }
  if (state.phase === 'connecting') return 'Connecting…';
  return '';
}
