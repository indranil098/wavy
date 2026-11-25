import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';

export function AccountPopover({ onClose }: { onClose: () => void }) {
  const auth = useStore((s) => s.auth);
  const setAuth = useStore((s) => s.setAuth);
  const setView = useStore((s) => s.setView);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [onClose]);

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
            {auth.account?.thumb ? (
              <img className="account-avatar" src={auth.account.thumb} alt="" draggable={false} />
            ) : (
              <span className="account-avatar account-avatar-fallback">
                {(auth.account?.name ?? '?').slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="account-id">
              <span className="account-name">{auth.account?.name ?? 'YouTube Music'}</span>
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

  return (
    <div className="account-anchor">
      <button
        className="win-btn account-btn"
        aria-label="Account"
        title={auth.authed ? auth.account?.name : 'Connect YouTube Music'}
        onClick={() => setOpen((v) => !v)}
      >
        {auth.authed && auth.account?.thumb ? (
          <img className="account-btn-avatar" src={auth.account.thumb} alt="" draggable={false} />
        ) : (
          <Icon name="library" size={13} />
        )}
      </button>
      {open && <AccountPopover onClose={() => setOpen(false)} />}
    </div>
  );
}
