import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';

/** Older builds stored a placeholder as if it were a name — treat it as unknown. */
function displayName(account: { name?: string } | null | undefined): string | null {
  const name = account?.name?.trim();
  return name && name !== 'YouTube Music account' ? name : null;
}

/**
 * yt3 throttles requests that carry the app's localhost origin. The avatar is a
 * plain public image; asking without a referrer returns it normally. If it still
 * fails, show the same initial the fallback uses instead of a broken-image icon.
 */
export function AccountAvatar({
  thumb,
  initial,
  className,
  fallback
}: {
  thumb?: string;
  initial: string;
  className: string;
  fallback: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [thumb]);

  if (!thumb || failed) return <>{fallback}</>;
  return (
    <img
      className={className}
      src={thumb}
      alt=""
      draggable={false}
      referrerPolicy="no-referrer"
      loading="eager"
      decoding="async"
      onError={() => setFailed(true)}
      title={initial}
    />
  );
}

export function AccountPopover({
  onClose,
  anchor
}: {
  onClose: () => void;
  anchor?: React.RefObject<HTMLDivElement | null>;
}) {
  const auth = useStore((s) => s.auth);
  const setAuth = useStore((s) => s.setAuth);
  const setView = useStore((s) => s.setView);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      // clicking the titlebar button toggles the popover itself
      if (anchor?.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [onClose, anchor]);

  const connect = async () => {
    setBusy(true);
    try {
      const res = await window.wavy.authConnect();
      setAuth(res);
    } catch {
      /* ignore */
    }
    setBusy(false);
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      const res = await window.wavy.authDisconnect();
      setAuth(res);
    } catch {
      /* ignore */
    }
    setBusy(false);
  };

  return (
    <div className="account-pop" ref={ref}>
      {auth.authed ? (
        <>
          <div className="account-head">
            <AccountAvatar
              thumb={auth.account?.thumb}
              initial={displayName(auth.account) ?? '?'}
              className="account-avatar"
              fallback={
                <span className="account-avatar account-avatar-fallback">
                  {(displayName(auth.account) ?? '?').slice(0, 1).toUpperCase()}
                </span>
              }
            />
            <div className="account-id">
              <span className="account-name">{displayName(auth.account) ?? 'YouTube Music'}</span>
              {auth.account?.email && <span className="account-email">{auth.account.email}</span>}
            </div>
          </div>
          <button
            className="account-action"
            onClick={() => {
              setView('settings');
              onClose();
            }}
          >
            <Icon name="settings" size={15} />
            <span>Account settings</span>
          </button>
          <button className="account-action account-action-dim" disabled={busy} onClick={disconnect}>
            <Icon name="close" size={14} />
            <span>{busy ? 'Disconnecting…' : 'Disconnect'}</span>
          </button>
        </>
      ) : (
        <>
          <div className="account-head">
            <span className="account-avatar account-avatar-fallback">W</span>
            <div className="account-id">
              <span className="account-name">Not signed in</span>
              <span className="account-email">Connect for your feed, history and mixes</span>
            </div>
          </div>
          <button className="account-action account-connect" disabled={busy} onClick={connect}>
            <Icon name="play" size={14} />
            <span>{busy ? 'Waiting for sign-in…' : 'Connect YouTube Music'}</span>
          </button>
          <small className="account-note">
            Opens the real Google sign-in page. Your password never touches Wavy — only the session
            cookie, encrypted on this PC.
          </small>
        </>
      )}
    </div>
  );
}

export function TitleBarAccountButton() {
  const auth = useStore((s) => s.auth);
  const [open, setOpen] = useState(false);
  // the popover listens for outside mousedown; the button itself must be
  // excluded or the mousedown closes it and the click immediately reopens it
  const anchorRef = useRef<HTMLDivElement>(null);

  return (
    <div className="account-anchor" ref={anchorRef}>
      <button
        className="win-btn account-btn"
        aria-label="Account"
        title={auth.authed ? auth.account?.name ?? 'Account' : 'Connect YouTube Music'}
        onClick={() => setOpen((v) => !v)}
      >
        <AccountAvatar
          thumb={auth.authed ? auth.account?.thumb : undefined}
          initial={displayName(auth.account) ?? 'W'}
          className="account-btn-avatar"
          fallback={
            auth.authed ? (
              <span className="account-btn-avatar account-btn-avatar-fallback">
                {(displayName(auth.account) ?? 'W').slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <Icon name="library" size={13} />
            )
          }
        />
      </button>
      {open && <AccountPopover onClose={() => setOpen(false)} anchor={anchorRef} />}
    </div>
  );
}
