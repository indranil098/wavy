import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('discord-rpc', () => {
  class FakeClient {
    static instances: FakeClient[] = [];
    listeners = new Map<string, Array<(...args: never[]) => void>>();
    loginArgs: { clientId?: string; accessToken?: string } | null = null;
    connectedWith: string | null = null;
    authenticatedWith: string | null = null;
    requests: string[] = [];
    subscriptions: string[] = [];
    activities: Array<Record<string, unknown>> = [];
    invites: string[] = [];
    closes: string[] = [];
    clears = 0;
    destroyed = false;
    user: { id: string; username: string } | null = null;
    constructor() {
      FakeClient.instances.push(this);
    }
    on(event: string, cb: (...args: never[]) => void): this {
      const list = this.listeners.get(event) ?? [];
      list.push(cb);
      this.listeners.set(event, list);
      return this;
    }
    emit(event: string, ...args: never[]): void {
      for (const cb of this.listeners.get(event) ?? []) cb(...args);
    }
    async connect(clientId: string): Promise<this> {
      this.connectedWith = clientId;
      return this;
    }
    async authenticate(token: string): Promise<this> {
      this.authenticatedWith = token;
      this.user = { id: '999', username: 'wavyuser' };
      this.emit('ready');
      return this;
    }
    async request(cmd: string): Promise<{ code: string }> {
      this.requests.push(cmd);
      return { code: 'test-code' };
    }
    async subscribe(event: string): Promise<{ unsubscribe: () => Promise<void> }> {
      this.subscriptions.push(event);
      return { unsubscribe: async () => undefined };
    }
    async login(opts: { clientId?: string; accessToken?: string }): Promise<this> {
      this.loginArgs = opts;
      if (opts.accessToken) return this.authenticate(opts.accessToken);
      return this;
    }
    async setActivity(activity: Record<string, unknown>): Promise<Record<string, never>> {
      this.activities.push(activity);
      return {};
    }
    async clearActivity(): Promise<Record<string, never>> {
      this.clears++;
      return {};
    }
    async sendJoinInvite(userId: string): Promise<Record<string, never>> {
      this.invites.push(userId);
      return {};
    }
    async closeJoinRequest(userId: string): Promise<Record<string, never>> {
      this.closes.push(userId);
      return {};
    }
    async destroy(): Promise<void> {
      this.destroyed = true;
    }
  }
  return { Client: FakeClient, default: { Client: FakeClient, register: () => undefined } };
});

type Subject = typeof import('../src/main/discordRpc');
type Auth = typeof import('../src/main/discordAuth');
type Snap = import('../src/shared/presence').PresenceSnapshot;
type Fake = InstanceType<(typeof import('discord-rpc'))['Client']> & {
  loginArgs: { clientId?: string } | null;
  authenticatedWith: string | null;
  requests: string[];
  subscriptions: string[];
  activities: Array<Record<string, unknown>>;
  invites: string[];
  closes: string[];
  clears: number;
  destroyed: boolean;
  emit(event: string, ...args: unknown[]): void;
};

const snap = (over: Partial<Snap> = {}): Snap => ({
  videoId: 'abc123',
  title: 'Midnight City',
  artist: 'M83',
  album: "Hurry Up, We're Dreaming",
  artwork: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
  playing: true,
  position: 30,
  duration: 200,
  ...over
});

let subject: Subject;
let auth: Auth;
let FakeClient: { instances: Fake[] };
let vaultDir: string;

beforeEach(async () => {
  vi.resetModules();
  vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wavy-vault-'));
  vi.stubEnv('WAVY_DISCORD_VAULT_DIR', vaultDir);
  // CI has no OS keystore; the plaintext vault is the explicit dev opt-in.
  vi.stubEnv('WAVY_DISCORD_ALLOW_PLAINTEXT_VAULT', '1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes('token/rpc')
          ? { rpc_token: 'rpc-token' }
          : { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 604800 }
    }))
  );
  subject = await import('../src/main/discordRpc');
  auth = await import('../src/main/discordAuth');
  const rpc = (await import('discord-rpc')) as unknown as { Client: typeof FakeClient };
  FakeClient = rpc.Client as typeof FakeClient;
  FakeClient.instances.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  try {
    fs.rmSync(vaultDir, { recursive: true, force: true });
  } catch {
    /* temp cleanup is best-effort */
  }
});

describe('buildActivity', () => {
  it('maps a playing snapshot to details/state with a progress bar', () => {
    const act = subject.buildActivity(snap(), 1_000_000);
    expect(act.details).toBe('Midnight City');
    expect(act.state).toBe("M83 · Hurry Up, We're Dreaming");
    expect(act.largeImageKey).toBe('https://i.ytimg.com/vi/abc123/hqdefault.jpg');
    expect(act.startTimestamp).toBe(970_000);
    expect(act.endTimestamp).toBe(1_170_000);
    expect(act.buttons?.[0]?.label).toBe('Listen on Wavy');
    expect(act.instance).toBe(false);
  });

  it('hides the progress bar and shows a paused badge when paused', () => {
    const act = subject.buildActivity(snap({ playing: false }));
    expect(act.smallImageKey).toBe('pause');
    expect(act.startTimestamp).toBeUndefined();
    expect(act.endTimestamp).toBeUndefined();
  });

  it('falls back to the logo asset and unknown artist', () => {
    const act = subject.buildActivity(snap({ artwork: null, artist: '', album: undefined }));
    expect(act.largeImageKey).toBe('logo');
    expect(act.state).toBe('Unknown artist');
  });

  it('truncates over-long fields to Discord\u2019s 128-char cap', () => {
    const act = subject.buildActivity(snap({ title: 'x'.repeat(300) }));
    expect([...act.details].length).toBeLessThanOrEqual(128);
    expect(act.details.endsWith('…')).toBe(true);
  });

  it('advertises a joinable room party while a room is live', () => {
    const act = subject.buildActivity(snap({ roomCode: 'K7P2QX', roomMembers: 3 }));
    expect(act.party).toEqual({ id: 'wavy-room-K7P2QX', size: [3, 4] });
    expect(act.secrets).toEqual({ join: 'wavy-room:K7P2QX' });
  });

  it('advertises a joinable track party when solo', () => {
    const act = subject.buildActivity(snap());
    expect(act.party).toEqual({ id: 'wavy-track-abc123', size: [1, 1] });
    expect(act.secrets).toEqual({ join: 'wavy-track:abc123' });
  });

  it('sends no party without a track or room', () => {
    const act = subject.buildActivity(snap({ videoId: '' }));
    expect(act.party).toBeUndefined();
    expect(act.secrets).toBeUndefined();
  });
});

describe('token vault', () => {
  it('round-trips the secret and tokens, and sign-out keeps the secret', () => {
    // The plaintext vault is a dev/test-only opt-in (no OS keystore in CI);
    // production refuses to store rather than writing base64 secrets.
    vi.stubEnv('WAVY_DISCORD_ALLOW_PLAINTEXT_VAULT', '1');
    expect(auth.hasClientSecret()).toBe(false);
    auth.setClientSecret('super-secret-value');
    expect(auth.getClientSecret()).toBe('super-secret-value');
    expect(auth.hasClientSecret()).toBe(true);

    auth.setTokens({ accessToken: 'tok-1', refreshToken: 'ref-1', expiresAt: 123_456 });
    expect(auth.getTokens()).toEqual({
      accessToken: 'tok-1',
      refreshToken: 'ref-1',
      expiresAt: 123_456
    });

    auth.clearTokens();
    expect(auth.getTokens()).toBeNull();
    expect(auth.getClientSecret()).toBe('super-secret-value');
  });

  it('refuses to store credentials when no OS keystore is available', () => {
    vi.stubEnv('WAVY_DISCORD_ALLOW_PLAINTEXT_VAULT', '');
    auth.setClientSecret('super-secret-value');
    expect(auth.getClientSecret()).toBe('');
    expect(auth.hasClientSecret()).toBe(false);
    auth.setTokens({ accessToken: 'tok-1', refreshToken: 'ref-1', expiresAt: 123_456 });
    expect(auth.getTokens()).toBeNull();
  });

  it('has no built-in secret filled yet (sign-in row stays hidden)', () => {
    expect(auth.hasBuiltInClientSecret()).toBe(false);
    expect(auth.getBuiltInClientSecret()).toBe('');
  });
});

describe('presence lifecycle (no sign-in)', () => {
  it('connects with the built-in application id when none is configured', async () => {
    subject.configureDiscordRpc({ enabled: true, clientId: '' });
    expect(FakeClient.instances).toHaveLength(1);
    const client = FakeClient.instances[0] as Fake;
    expect(client.loginArgs?.clientId).toBe('1581036239338082316');
  });

  it('connects, pushes the current track, clears on stop, and tears down on disable', async () => {
    subject.configureDiscordRpc({ enabled: true, clientId: '123456789012345678' });
    expect(FakeClient.instances).toHaveLength(1);
    const client = FakeClient.instances[0] as Fake;
    expect(client.loginArgs?.clientId).toBe('123456789012345678');
    expect(subject.getDiscordStatus().status).toBe('connecting');

    // nothing is sent before the socket is ready; the snapshot is cached
    subject.pushPresence(snap());
    expect(client.activities).toHaveLength(0);
    client.emit('ready');
    expect(subject.getDiscordStatus().status).toBe('connected');
    expect(client.activities).toHaveLength(1);
    expect(client.activities[0]?.details).toBe('Midnight City');

    subject.pushPresence(snap({ title: 'Second Song', videoId: 'xyz789' }));
    expect(client.activities).toHaveLength(2);
    expect(client.activities[1]?.details).toBe('Second Song');

    subject.pushPresence(null);
    expect(client.clears).toBe(1);

    subject.configureDiscordRpc({ enabled: false });
    expect(client.destroyed).toBe(true);
    expect(subject.getDiscordStatus().status).toBe('disabled');
  });
});

describe('Discord sign-in', () => {
  it('reports an actionable error when no secret is saved', () => {
    subject.signInDiscord('123456789012345678');
    const st = subject.getDiscordAuthStatus();
    expect(st.auth).toBe('error');
    expect(st.detail).toContain('available in this build');
    expect(FakeClient.instances).toHaveLength(0);
  });

  it('runs the in-client approval, authenticates, subscribes to joins, and answers requests', async () => {
    auth.setClientSecret('the-secret');
    subject.configureDiscordRpc({ enabled: true, clientId: '123456789012345678' });
    subject.signInDiscord('123456789012345678');

    await vi.waitFor(() => {
      expect(subject.getDiscordAuthStatus().auth).toBe('signed-in');
    });
    expect(subject.getDiscordAuthStatus().username).toBe('wavyuser');
    expect(subject.getDiscordAuthStatus().hasSecret).toBe(true);

    const client = FakeClient.instances[FakeClient.instances.length - 1] as Fake;
    expect(client.requests).toContain('AUTHORIZE');
    expect(client.authenticatedWith).toBe('access-1');
    expect(client.subscriptions).toContain('ACTIVITY_JOIN_REQUEST');
    expect(client.subscriptions).toContain('GAME_JOIN');
    expect(auth.getTokens()?.refreshToken).toBe('refresh-1');

    subject.replyDiscordJoin('42', true);
    subject.replyDiscordJoin('43', false);
    expect(client.invites).toEqual(['42']);
    expect(client.closes).toEqual(['43']);
  });

  it('reuses a saved token silently on the next connect', async () => {
    auth.setClientSecret('the-secret');
    auth.setTokens({
      accessToken: 'saved-token',
      refreshToken: 'saved-refresh',
      expiresAt: Date.now() + 3_600_000
    });
    subject.configureDiscordRpc({ enabled: true, clientId: '123456789012345678' });

    await vi.waitFor(() => {
      expect(subject.getDiscordAuthStatus().auth).toBe('signed-in');
    });
    const client = FakeClient.instances[FakeClient.instances.length - 1] as Fake;
    expect(client.authenticatedWith).toBe('saved-token');
    expect(client.requests).not.toContain('AUTHORIZE');
  });

  it('sign-out forgets the tokens and falls back to presence-only', async () => {
    auth.setClientSecret('the-secret');
    auth.setTokens({
      accessToken: 'saved-token',
      refreshToken: 'saved-refresh',
      expiresAt: Date.now() + 3_600_000
    });
    subject.configureDiscordRpc({ enabled: true, clientId: '123456789012345678' });
    await vi.waitFor(() => {
      expect(subject.getDiscordAuthStatus().auth).toBe('signed-in');
    });

    subject.signOutDiscord();
    expect(auth.getTokens()).toBeNull();
    expect(auth.getClientSecret()).toBe('the-secret');
    expect(subject.getDiscordAuthStatus().auth).toBe('signed-out');

    const last = FakeClient.instances[FakeClient.instances.length - 1] as Fake;
    expect(last.loginArgs?.clientId).toBe('123456789012345678');
    expect(last.authenticatedWith).toBeNull();
  });
});
