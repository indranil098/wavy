import { BrowserWindow, ipcMain } from 'electron';
import { Client } from 'discord-rpc';
import { getLibrary, loadLibrary } from './library';
import {
  clearTokens,
  exchangeCode,
  fetchRpcToken,
  getClientSecret,
  getTokens,
  hasBuiltInClientSecret,
  hasClientSecret,
  refreshTokens,
  setTokens
} from './discordAuth';
import {
  DEFAULT_DISCORD_CLIENT_ID,
  WAVY_HOME_URL,
  type DiscordAuthStatus,
  type DiscordConfig,
  type DiscordStatus,
  type PresenceSnapshot
} from '../shared/presence';

/**
 * Discord Rich Presence over the local IPC socket, with optional account
 * sign-in.
 *
 * Presence-only mode needs just an application client id: connect to the
 * desktop client's pipe and SET_ACTIVITY. Signing in (Settings → Connections)
 * runs Discord's in-client OAuth: the AUTHORIZE command makes Discord itself
 * show the approval popup, we exchange the code for tokens (see
 * discordAuth.ts) and AUTHENTICATE the connection. A signed-in connection
 * additionally receives join events — friends can click Join on the activity
 * (party + join secret) and Wavy opens the same room/track.
 *
 * No tokens, chat access, or network beyond Discord's own endpoints: the
 * socket is local, and the only HTTPS calls are Discord's token endpoints.
 */

/** Discord caps activity text fields at 128 characters. */
function trunc(text: string, max = 128): string {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max - 1).join('').trimEnd() + '…';
}

export interface DiscordActivity {
  details: string;
  state: string;
  largeImageKey?: string;
  largeImageText?: string;
  smallImageKey?: string;
  smallImageText?: string;
  startTimestamp?: number;
  endTimestamp?: number;
  buttons: Array<{ label: string; url: string }>;
  party?: { id: string; size: [number, number] };
  secrets?: { join: string };
  instance: boolean;
}

/**
 * The activity payload for one snapshot. Pure, so the mapping (timestamps,
 * fallbacks, truncation, party secrets) is unit-testable without a client.
 *
 * A live Listen Together room advertises `wavy-room:<CODE>` so a friend
 * clicking Join lands in the room; otherwise the current track advertises
 * `wavy-track:<videoId>` and joining plays that track.
 */
export function buildActivity(snap: PresenceSnapshot, now: number = Date.now()): DiscordActivity {
  const title = trunc(snap.title.trim() || 'Unknown title');
  const artist = snap.artist.trim();
  const album = snap.album?.trim() ?? '';
  const state = trunc([artist, album].filter(Boolean).join(' · ') || 'Unknown artist');
  const artwork =
    typeof snap.artwork === 'string' && /^https:\/\//i.test(snap.artwork)
      ? snap.artwork
      : undefined;
  const activity: DiscordActivity = {
    details: title,
    state,
    largeImageKey: artwork ?? 'logo',
    largeImageText: trunc(album || artist || title),
    buttons: [{ label: 'Listen on Wavy', url: WAVY_HOME_URL }],
    instance: false
  };
  const roomCode = typeof snap.roomCode === 'string' ? snap.roomCode : '';
  if (/^[A-Z0-9]{6}$/.test(roomCode)) {
    const members = Math.min(4, Math.max(1, Math.round(snap.roomMembers ?? 1)));
    activity.party = { id: `wavy-room-${roomCode}`, size: [members, 4] };
    activity.secrets = { join: `wavy-room:${roomCode}` };
  } else if (snap.videoId) {
    activity.party = { id: `wavy-track-${snap.videoId}`, size: [1, 1] };
    activity.secrets = { join: `wavy-track:${snap.videoId}` };
  }
  if (!snap.playing) {
    activity.smallImageKey = 'pause';
    activity.smallImageText = 'Paused';
  } else if (snap.duration > 0) {
    const start = Math.round(now - Math.max(0, snap.position) * 1000);
    activity.startTimestamp = start;
    activity.endTimestamp = start + Math.round(snap.duration * 1000);
  }
  return activity;
}

function sanitiseSnapshot(raw: unknown): PresenceSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<PresenceSnapshot>;
  if (typeof s.videoId !== 'string' || !s.videoId) return null;
  const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.slice(0, max) : '');
  const num = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  const rawCode =
    typeof s.roomCode === 'string' ? s.roomCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase() : '';
  return {
    videoId: s.videoId,
    title: str(s.title, 300),
    artist: str(s.artist, 300),
    album: str(s.album, 300) || undefined,
    artwork:
      typeof s.artwork === 'string' && /^https:\/\//i.test(s.artwork)
        ? s.artwork.slice(0, 2000)
        : null,
    playing: s.playing === true,
    position: num(s.position),
    duration: num(s.duration),
    roomCode: /^[A-Z0-9]{4,8}$/.test(rawCode) ? rawCode : undefined,
    roomMembers: num(s.roomMembers) > 0 ? Math.min(99, Math.round(num(s.roomMembers))) : undefined
  };
}

let config: Required<DiscordConfig> = { enabled: false, clientId: '' };
let client: Client | null = null;
let ready = false;
let current: PresenceSnapshot | null = null;
let lastSentJson = '';
let status: DiscordStatus = { status: 'disabled' };
let authStatus: DiscordAuthStatus = { auth: 'signed-out' };
/** true between an explicit Sign in click and success/failure */
let wantAuth = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelayMs = 5000;
/** bumped on every configure/disable so a stale in-flight login can tell */
let generation = 0;

function broadcast(channel: string, payload: unknown): void {
  const windows = BrowserWindow?.getAllWindows?.() ?? [];
  for (const win of windows) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function setStatus(next: DiscordStatus): void {
  if (next.status === status.status && next.detail === status.detail) return;
  status = next;
  broadcast('wavy:discord-status', status);
}

function setAuthStatus(next: Partial<DiscordAuthStatus>): void {
  const merged: DiscordAuthStatus = {
    ...authStatus,
    ...next,
    hasSecret: hasClientSecret(),
    builtInSecret: hasBuiltInClientSecret()
  };
  if (
    merged.auth === authStatus.auth &&
    merged.username === authStatus.username &&
    merged.hasSecret === authStatus.hasSecret &&
    merged.builtInSecret === authStatus.builtInSecret &&
    merged.detail === authStatus.detail
  ) {
    return;
  }
  authStatus = merged;
  broadcast('wavy:discord-auth', authStatus);
}

export function getDiscordStatus(): DiscordStatus {
  return status;
}

export function getDiscordAuthStatus(): DiscordAuthStatus {
  return { ...authStatus, hasSecret: hasClientSecret(), builtInSecret: hasBuiltInClientSecret() };
}

function resolveClientId(): string {
  const custom = config.clientId.trim();
  if (/^\d{5,}$/.test(custom)) return custom;
  const env = (process.env.WAVY_DISCORD_CLIENT_ID ?? '').trim();
  if (/^\d{5,}$/.test(env)) return env;
  return /^\d{5,}$/.test(DEFAULT_DISCORD_CLIENT_ID) ? DEFAULT_DISCORD_CLIENT_ID : '';
}

function scheduleRetry(gen: number): void {
  if (retryTimer) clearTimeout(retryTimer);
  const delay = retryDelayMs;
  retryDelayMs = Math.min(60_000, retryDelayMs * 2);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (gen === generation) void connect(gen);
  }, delay);
  retryTimer.unref?.();
}

function destroyClient(): void {
  ready = false;
  lastSentJson = '';
  const c = client;
  client = null;
  if (c) void c.destroy().catch(() => undefined);
}

function applyPresence(): void {
  if (!ready || !client) return;
  if (!current) {
    if (lastSentJson) {
      lastSentJson = '';
      void client.clearActivity().catch(() => undefined);
    }
    return;
  }
  const activity = buildActivity(current);
  const json = JSON.stringify(activity);
  if (json === lastSentJson) return;
  lastSentJson = json;
  void client.setActivity(activity).catch((err) => {
    // a rejected update (socket died under us) must be re-sent after reconnect
    lastSentJson = '';
    console.warn('[wavy] discord setActivity failed:', (err as Error)?.message ?? err);
  });
}

/**
 * Friend-side events, only delivered on an authenticated connection: someone
 * asked to join our session, or our own client accepted a join and Discord
 * hands us the target (room code / track id) to open.
 */
function subscribeJoinEvents(c: Client, gen: number): void {
  for (const evt of ['ACTIVITY_JOIN_REQUEST', 'GAME_JOIN', 'ACTIVITY_JOIN'] as const) {
    void c.subscribe(evt).catch(() => undefined);
  }
  c.on('ACTIVITY_JOIN_REQUEST', (data) => {
    if (gen !== generation || client !== c) return;
    const user = data?.user;
    if (user?.id) {
      broadcast('wavy:discord-join-request', {
        userId: user.id,
        username: user.username ?? 'Someone on Discord'
      });
    }
  });
  const onJoin = (data: { secret?: string }): void => {
    if (gen !== generation || client !== c) return;
    if (typeof data?.secret === 'string' && data.secret) {
      broadcast('wavy:discord-join', { secret: data.secret });
    }
  };
  c.on('GAME_JOIN', onJoin);
  c.on('ACTIVITY_JOIN', onJoin);
}

function wireClient(c: Client, gen: number): void {
  c.on('ready', () => {
    if (gen !== generation || client !== c) {
      void c.destroy().catch(() => undefined);
      return;
    }
    ready = true;
    retryDelayMs = 5000;
    console.log(
      '[wavy] discord presence connected' +
        (c.user ? ` as ${c.user.username ?? c.user.id}` : ' (presence-only)')
    );
    setStatus({ status: 'connected' });
    if (c.user) {
      setAuthStatus({ auth: 'signed-in', username: c.user.username, detail: undefined });
      subscribeJoinEvents(c, gen);
    }
    applyPresence();
  });
  c.on('disconnected', () => {
    if (gen !== generation || client !== c) return;
    ready = false;
    client = null;
    lastSentJson = '';
    console.log('[wavy] discord presence disconnected — will retry');
    if (config.enabled) {
      setStatus({ status: 'not-found' });
      scheduleRetry(gen);
    }
  });
  c.on('error', (err) => {
    console.warn('[wavy] discord rpc error:', err?.message ?? err);
  });
}

async function loginPresenceOnly(cl: Client, clientId: string): Promise<void> {
  await cl.login({ clientId });
}

async function connect(gen: number): Promise<void> {
  if (!config.enabled || gen !== generation) return;
  const clientId = resolveClientId();
  if (!clientId) {
    setStatus({
      status: 'error',
      detail: 'Discord presence is unavailable in this build.'
    });
    return;
  }
  setStatus({ status: 'connecting' });
  let c: Client | null = null;
  const stale = (): boolean => gen !== generation || client !== c;
  const fresh = (): Client => {
    c = new Client({ transport: 'ipc' });
    client = c;
    wireClient(c, gen);
    return c;
  };
  try {
    const secret = getClientSecret();
    let tokens = getTokens();
    if (tokens && tokens.expiresAt <= Date.now() && tokens.refreshToken && secret) {
      try {
        tokens = await refreshTokens(clientId, secret, tokens.refreshToken);
        setTokens(tokens);
      } catch {
        tokens = null;
      }
      if (stale()) return;
    }

    if (tokens) {
      const cl = fresh();
      try {
        await cl.connect(clientId);
        if (stale()) return;
        await cl.authenticate(tokens.accessToken);
        return;
      } catch (err) {
        if (stale()) return;
        console.warn(
          '[wavy] discord authenticate failed:',
          (err as Error)?.message ?? err
        );
        clearTokens();
        destroyClient();
        if (!(secret && wantAuth)) {
          await loginPresenceOnly(fresh(), clientId);
          return;
        }
        // fall through to a fresh in-client approval below
      }
    }

    if (secret && wantAuth) {
      const cl = fresh();
      await cl.connect(clientId);
      if (stale()) return;
      let rpcToken: string | undefined;
      try {
        rpcToken = await fetchRpcToken(clientId, secret);
      } catch {
        rpcToken = undefined;
      }
      if (stale()) return;
      const args: Record<string, unknown> = {
        scopes: ['identify', 'rpc'],
        client_id: clientId
      };
      if (rpcToken) args.rpc_token = rpcToken;
      const { code } = await cl.request<{ code: string }>('AUTHORIZE', args);
      if (stale()) return;
      const freshTokens = await exchangeCode(clientId, secret, code);
      setTokens(freshTokens);
      if (stale()) return;
      await cl.authenticate(freshTokens.accessToken);
      return;
    }

    await loginPresenceOnly(fresh(), clientId);
  } catch (err) {
    if (gen !== generation || client !== c) return;
    ready = false;
    client = null;
    lastSentJson = '';
    const message = (err as Error)?.message ?? String(err);
    console.warn('[wavy] discord connect failed:', message);
    if (!config.enabled) return;
    if (wantAuth) {
      // never loop the approval popup on retry — presence-only from here
      wantAuth = false;
      setAuthStatus({ auth: 'error', detail: trunc(message, 160) });
    }
    // "Could not connect" means Discord is not running yet — keep trying.
    // Anything else (bad client id, pipe trouble) also backs off, but say so.
    if (/could not connect|ENOENT|ECONNREFUSED|pipe/i.test(message)) {
      setStatus({ status: 'not-found' });
    } else {
      setStatus({ status: 'error', detail: trunc(message, 160) });
    }
    scheduleRetry(gen);
  }
}

/** (Re)configure from the Settings toggle / client-id field. */
export function configureDiscordRpc(next: DiscordConfig): void {
  const enabled = next.enabled === true;
  const clientId = typeof next.clientId === 'string' ? next.clientId.slice(0, 40) : '';
  const unchanged =
    enabled === config.enabled && clientId === config.clientId && (client !== null || !enabled);
  config = { enabled, clientId };
  if (!enabled) {
    wantAuth = false;
    generation++;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    destroyClient();
    setStatus({ status: 'disabled' });
    return;
  }
  if (unchanged && (ready || client)) return;
  generation++;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryDelayMs = 5000;
  destroyClient();
  void connect(generation);
}

/**
 * Explicit “Sign in with Discord”: ensures presence is on, then either
 * silently authenticates with the saved token or runs Discord's in-client
 * approval popup (AUTHORIZE) to mint a fresh one.
 */
export function signInDiscord(clientIdOverride?: unknown): void {
  const secret = getClientSecret();
  wantAuth = true;
  if (!secret) {
    setAuthStatus({
      auth: 'error',
      detail: 'Discord sign-in isn’t available in this build.'
    });
    return;
  }
  const wasEnabled = config.enabled;
  const clientId =
    typeof clientIdOverride === 'string' && clientIdOverride.trim()
      ? clientIdOverride.trim().slice(0, 40)
      : config.clientId;
  setAuthStatus({ auth: 'signing-in', detail: undefined });
  configureDiscordRpc({ enabled: true, clientId });
  if (wasEnabled) {
    // already connected presence-only: force a fresh connection that authorizes
    generation++;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    retryDelayMs = 5000;
    destroyClient();
    void connect(generation);
  }
}

/** Forget the tokens (the secret stays saved) and drop back to presence-only. */
export function signOutDiscord(): void {
  wantAuth = false;
  clearTokens();
  setAuthStatus({ auth: 'signed-out', username: undefined, detail: undefined });
  generation++;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryDelayMs = 5000;
  destroyClient();
  if (config.enabled) void connect(generation);
}

/** Answer a friend's join request: invite them in, or close the request. */
export function replyDiscordJoin(userId: unknown, accept: unknown): void {
  if (!client || typeof userId !== 'string' || !userId) return;
  const pending =
    accept === true ? client.sendJoinInvite(userId) : client.closeJoinRequest(userId);
  void pending.catch(() => undefined);
}

/** Renderer playback reports land here; safe to call at any rate. */
export function pushPresence(snapshot: PresenceSnapshot | null): void {
  current = sanitiseSnapshot(snapshot);
  applyPresence();
}

/** Boot from the persisted settings (called once, after the library loads). */
export function initDiscordRpc(): void {
  try {
    loadLibrary();
  } catch {
    /* empty library — presence starts disabled */
  }
  const settings = getLibrary().settings;
  configureDiscordRpc({
    enabled: settings.discordPresence === true,
    clientId: settings.discordClientId ?? ''
  });
}

export function shutdownDiscordRpc(): void {
  generation++;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  destroyClient();
}

export function registerDiscordIpc(): void {
  ipcMain.on('wavy:presence', (_event, snapshot: unknown) => {
    pushPresence(snapshot as PresenceSnapshot | null);
  });
  ipcMain.on('wavy:discord-set', (_event, cfg: DiscordConfig) => {
    configureDiscordRpc(cfg ?? { enabled: false });
  });
  ipcMain.on('wavy:discord-signin', (_event, payload?: { clientId?: string }) => {
    signInDiscord(payload?.clientId);
  });
  ipcMain.on('wavy:discord-signout', () => {
    signOutDiscord();
  });
  ipcMain.on(
    'wavy:discord-join-reply',
    (_event, payload?: { userId?: string; accept?: boolean }) => {
      replyDiscordJoin(payload?.userId, payload?.accept);
    }
  );
  ipcMain.handle('wavy:discord-status-get', () => status);
  ipcMain.handle('wavy:discord-auth-get', () => getDiscordAuthStatus());
}
