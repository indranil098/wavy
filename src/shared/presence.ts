/**
 * Discord Rich Presence — the shared vocabulary between the renderer (which
 * knows what is playing) and the main process (which owns the Discord IPC
 * connection). Presence is local only: the main process talks to the user's
 * own Discord desktop over its local socket; nothing goes to a server.
 */

export interface PresenceSnapshot {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  /** https artwork URL for the large image; null falls back to the logo asset */
  artwork?: string | null;
  playing: boolean;
  /** seconds into the track when this snapshot was taken */
  position: number;
  /** seconds; 0 when unknown (no progress bar is shown then) */
  duration: number;
  /** Listen Together room code while a room is live — friends get a Join button */
  roomCode?: string;
  /** people currently in the room (including the user) */
  roomMembers?: number;
}

export type DiscordStatusKind =
  | 'disabled'
  | 'connecting'
  | 'connected'
  | 'not-found'
  | 'error';

export interface DiscordStatus {
  status: DiscordStatusKind;
  detail?: string;
}

export interface DiscordConfig {
  enabled: boolean;
  /** user's own Discord application id; falls back to the built-in one */
  clientId?: string;
}

/**
 * Wavy's own Discord application id (public identifier, safe to ship in the
 * bundle — Discord shows it to every user who approves the app). Presence
 * works with this alone; account sign-in additionally needs the application
 * secret, which lives obfuscated in src/main/discordAuth.ts.
 */
export const DEFAULT_DISCORD_CLIENT_ID = '1581036239338082316';

export const WAVY_HOME_URL = 'https://github.com/indranil098/wavy';

/**
 * Account linking (Discord OAuth over the RPC pipe). Presence works without
 * signing in; signing in ties the activity to the user's Discord account so
 * friends can request to join the session from their client.
 */
export type DiscordAuthKind = 'signed-out' | 'signing-in' | 'signed-in' | 'error';

export interface DiscordAuthStatus {
  auth: DiscordAuthKind;
  /** Discord username once signed in */
  username?: string;
  /** whether an application secret is saved in the local vault */
  hasSecret?: boolean;
  /** whether the build carries Wavy's own application secret (sign-in available) */
  builtInSecret?: boolean;
  detail?: string;
}

export interface DiscordJoinRequest {
  userId: string;
  username: string;
}
