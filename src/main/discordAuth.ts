import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchChecked } from './http';

/**
 * Discord OAuth credentials + tokens for RPC sign-in.
 *
 * Sign-in uses Discord's in-client authorization: the app asks the connected
 * Discord desktop to show its approval popup (the AUTHORIZE RPC command), so
 * there is no browser redirect and no loopback server to keep alive. The
 * returned code is exchanged here for an access/refresh token pair.
 *
 * Everything sensitive lives in one small vault file in userData. Values are
 * encrypted with Electron's safeStorage (DPAPI on Windows/KWallet when
 * available). Where no OS keystore exists the vault REFUSES to store — a
 * base64 'encryption' fallback is just plaintext with extra steps, and a
 * user-pasted client secret must never sit in a world-readable JSON file.
 * The single exception is an explicit developer opt-in:
 * WAVY_DISCORD_ALLOW_PLAINTEXT_VAULT=1 (dev/test only). The client secret
 * is never sent anywhere except Discord's token endpoints.
 */

export interface DiscordTokens {
  accessToken: string;
  refreshToken?: string;
  /** epoch ms when the access token stops working */
  expiresAt: number;
}

interface VaultFile {
  secretEnc?: string;
  accessEnc?: string;
  refreshEnc?: string;
  expiresAt?: number;
}

const TOKEN_URL = 'https://discord.com/api/oauth2/token';
const RPC_TOKEN_URL = 'https://discord.com/api/oauth2/token/rpc';

function vaultDir(): string {
  const override = process.env.WAVY_DISCORD_VAULT_DIR;
  if (override) return override;
  try {
    const userData = app?.getPath?.('userData');
    if (userData) return userData;
  } catch {
    /* fall through */
  }
  return os.tmpdir();
}

function vaultPath(): string {
  return path.join(vaultDir(), 'discord-vault.json');
}

function plaintextVaultAllowed(): boolean {
  return process.env.WAVY_DISCORD_ALLOW_PLAINTEXT_VAULT === '1';
}

let plaintextWarned = false;
function warnPlaintextRefused(): void {
  if (plaintextWarned) return;
  plaintextWarned = true;
  console.warn(
    '[wavy] Discord vault: OS keystore unavailable — refusing to store credentials ' +
      '(set WAVY_DISCORD_ALLOW_PLAINTEXT_VAULT=1 only for local development)'
  );
}

export function encryptValue(plain: string): string {
  try {
    if (safeStorage?.isEncryptionAvailable?.()) {
      return 's1:' + safeStorage.encryptString(plain).toString('base64');
    }
  } catch {
    /* fall through to the refusal below */
  }
  if (!plaintextVaultAllowed()) {
    warnPlaintextRefused();
    return '';
  }
  return 'b1:' + Buffer.from(plain, 'utf8').toString('base64');
}

export function decryptValue(stored: string): string | null {
  try {
    if (stored.startsWith('s1:')) {
      if (!safeStorage?.isEncryptionAvailable?.()) return null;
      return safeStorage.decryptString(Buffer.from(stored.slice(3), 'base64'));
    }
    if (stored.startsWith('b1:')) {
      // Legacy plaintext entries are honoured only under the same explicit
      // dev opt-in that writes them; otherwise the sign-in simply repeats.
      if (!plaintextVaultAllowed()) return null;
      return Buffer.from(stored.slice(3), 'base64').toString('utf8');
    }
  } catch {
    return null;
  }
  return null;
}

function readVault(): VaultFile {
  try {
    const raw = fs.readFileSync(vaultPath(), 'utf8');
    const parsed = JSON.parse(raw) as VaultFile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeVault(vault: VaultFile): void {
  try {
    const dir = vaultDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(vaultPath(), JSON.stringify(vault), 'utf8');
  } catch (err) {
    console.warn('[wavy] discord vault write failed:', (err as Error)?.message ?? err);
  }
}

export function getClientSecret(): string {
  const vault = readVault();
  if (vault.secretEnc) {
    const saved = decryptValue(vault.secretEnc);
    if (saved) return saved;
  }
  return getBuiltInClientSecret();
}

/**
 * Wavy's built-in application secret, stored obfuscated (XOR keystream +
 * base64) so it never sits in the bundle as readable text.
 *
 * Honest limit: a desktop app must present this secret to Discord's token
 * endpoint at runtime, so anyone who unpacks the app can recover it —
 * obfuscation keeps it out of casual view, it does not make it unstealable.
 * That is the standard posture for Discord desktop OAuth apps; rotate the
 * secret in the Developer Portal if it is ever abused.
 *
 * To fill: `obfuscateBuiltInSecret('<secret>')` in a REPL, paste the blob.
 */
const BUILT_IN_SECRET_OBFUSCATED = '';
const BUILT_IN_SECRET_KEY = 'wavy::built-in::discord-app-secret::v1';

export function obfuscateBuiltInSecret(plain: string): string {
  const key = Buffer.from(BUILT_IN_SECRET_KEY, 'utf8');
  const bytes = Buffer.from(plain, 'utf8');
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= key[i % key.length];
  return bytes.toString('base64');
}

export function getBuiltInClientSecret(): string {
  if (!BUILT_IN_SECRET_OBFUSCATED) return '';
  try {
    const key = Buffer.from(BUILT_IN_SECRET_KEY, 'utf8');
    const bytes = Buffer.from(BUILT_IN_SECRET_OBFUSCATED, 'base64');
    for (let i = 0; i < bytes.length; i++) bytes[i] ^= key[i % key.length];
    return bytes.toString('utf8');
  } catch {
    return '';
  }
}

export function hasBuiltInClientSecret(): boolean {
  return getBuiltInClientSecret().length > 0;
}

export function hasClientSecret(): boolean {
  return getClientSecret().length > 0;
}

/** Empty string clears the saved secret. */
export function setClientSecret(secret: string): void {
  const vault = readVault();
  const trimmed = secret.trim();
  if (trimmed) vault.secretEnc = encryptValue(trimmed);
  else delete vault.secretEnc;
  writeVault(vault);
}

export function getTokens(): DiscordTokens | null {
  const vault = readVault();
  if (!vault.accessEnc) return null;
  const accessToken = decryptValue(vault.accessEnc);
  if (!accessToken) return null;
  return {
    accessToken,
    refreshToken: vault.refreshEnc ? (decryptValue(vault.refreshEnc) ?? undefined) : undefined,
    expiresAt: typeof vault.expiresAt === 'number' ? vault.expiresAt : 0
  };
}

export function setTokens(tokens: DiscordTokens): void {
  const vault = readVault();
  vault.accessEnc = encryptValue(tokens.accessToken);
  if (tokens.refreshToken) vault.refreshEnc = encryptValue(tokens.refreshToken);
  else delete vault.refreshEnc;
  vault.expiresAt = tokens.expiresAt;
  writeVault(vault);
}

/** Drops the tokens but keeps the client secret (sign-out). */
export function clearTokens(): void {
  const vault = readVault();
  delete vault.accessEnc;
  delete vault.refreshEnc;
  delete vault.expiresAt;
  writeVault(vault);
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error_description?: string;
  error?: string;
}

async function tokenRequest(url: string, body: URLSearchParams | string, json = false): Promise<TokenResponse> {
  const res = await fetchChecked(url, {
    method: 'POST',
    headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
    body
  });
  const payload = (await res.json().catch(() => null)) as TokenResponse | null;
  if (!res.ok || !payload?.access_token) {
    const detail = payload?.error_description || payload?.error || `HTTP ${res.status}`;
    throw new Error(`Discord token request failed: ${detail}`);
  }
  return payload;
}

function toTokens(payload: TokenResponse): DiscordTokens {
  const expiresInMs = (payload.expires_in ?? 604_800) * 1000;
  return {
    accessToken: payload.access_token as string,
    refreshToken: payload.refresh_token,
    // one minute of skew so a token never dies mid-handshake
    expiresAt: Date.now() + expiresInMs - 60_000
  };
}

/** Authorization code (from the in-client approval) → token pair. */
export async function exchangeCode(
  clientId: string,
  clientSecret: string,
  code: string
): Promise<DiscordTokens> {
  const payload = await tokenRequest(
    TOKEN_URL,
    new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code
    })
  );
  return toTokens(payload);
}

export async function refreshTokens(
  clientId: string,
  clientSecret: string,
  refreshToken: string
): Promise<DiscordTokens> {
  const payload = await tokenRequest(
    TOKEN_URL,
    new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    })
  );
  const tokens = toTokens(payload);
  // Discord rotates refresh tokens; keep the old one only if none came back
  if (!tokens.refreshToken) tokens.refreshToken = refreshToken;
  return tokens;
}

/**
 * Short-lived rpc_token required by newer Discord clients for the AUTHORIZE
 * command. Best-effort: callers proceed without it when the call fails.
 */
export async function fetchRpcToken(clientId: string, clientSecret: string): Promise<string> {
  const res = await fetchChecked(RPC_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret })
  });
  const payload = (await res.json().catch(() => null)) as { rpc_token?: string } | null;
  if (!res.ok || !payload?.rpc_token) {
    throw new Error(`Discord rpc_token request failed: HTTP ${res.status}`);
  }
  return payload.rpc_token;
}
