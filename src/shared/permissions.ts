/**
 * Permissions the app's own windows may use. Everything else is denied:
 * Electron approves permission requests by default, and the app needs none of
 * them — its renderer only writes the clipboard (copy room code) and picks an
 * audio output for playback. The remote Google sign-in window lives in its own
 * partition and gets nothing at all (see src/main/permissions.ts).
 */
export const ALLOWED_APP_PERMISSIONS: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
  'speaker-selection'
]);

export function isAllowedAppPermission(permission: string): boolean {
  return ALLOWED_APP_PERMISSIONS.has(permission);
}
