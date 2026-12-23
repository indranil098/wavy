import { session, type Session } from 'electron';
import { isAllowedAppPermission } from '../shared/permissions';
import { authSession } from './providers/auth';

/**
 * Electron's default is to approve session permission requests — camera,
 * microphone, geolocation, notifications, screen capture and the rest.
 *
 * Wavy's own windows need only clipboard writes and audio-output selection
 * (speaker-selection), so the default session gets exactly that allowlist and
 * nothing else. The Google sign-in window loads remote content in its own
 * partition (persist:wavy-auth); it gets no permissions at all.
 */
function installAppPermissionPolicy(): void {
  const ses: Session = session.defaultSession;
  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(isAllowedAppPermission(permission));
  });
  ses.setPermissionCheckHandler((_webContents, permission) => isAllowedAppPermission(permission));
}

function denyAllPermissions(ses: Session): void {
  ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
}

export function installPermissionPolicy(): void {
  installAppPermissionPolicy();
  denyAllPermissions(authSession());
}
