import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useStore } from '../store';
import { Icon } from './Icons';
import logoMark from '../assets/logo.png';

/**
 * The pre-install update popup — the one moment the updater interrupts.
 *
 * It opens only when an update is fully downloaded and sitting ready to
 * install ('ready'), never during check/download, and the user can wave it
 * away ("Later" — remembered per version, and closing Wavy still applies
 * the update on quit, same as always). Everything shown comes from the
 * actual GitHub release: its body as the notes, its Windows installer
 * asset by name and size, and a link back to the release page.
 */

function fmtSize(bytes?: number): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function fmtDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Inline markdown: **bold**, `code`, [label](https://…) — everything else is plain text. */
function inline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text
    .split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/\S+)/g)
    .filter(Boolean);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`')) return <code key={key}>{part.slice(1, -1)}</code>;
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={key}
          href={part}
          onClick={(e) => {
            e.preventDefault();
            window.wavy.openExternal?.(part);
          }}
        >
          {part}
        </a>
      );
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      const [, label, href] = link;
      const safe = /^https?:\/\//i.test(href);
      return safe ? (
        <a
          key={key}
          href={href}
          onClick={(e) => {
            e.preventDefault();
            window.wavy.openExternal?.(href);
          }}
        >
          {label}
        </a>
      ) : (
        <span key={key}>{label}</span>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

/**
 * Minimal, safe rendering of a GitHub release body. Raw HTML is stripped
 * (never injected), headings/lists/paragraphs map to real elements.
 */
function ReleaseNotes({ body }: { body: string }) {
  const clean = body.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').trim();
  if (!clean) return null;
  const lines = clean.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let key = 0;
  const flushList = () => {
    if (!list.length) return;
    const items = list;
    list = [];
    blocks.push(
      <ul key={`ul-${key++}`}>
        {items.map((item, i) => (
          <li key={i}>{inline(item, `li-${key}-${i}`)}</li>
        ))}
      </ul>
    );
  };
  for (const raw of lines) {
    const line = raw.trim();
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    const bullet = line.match(/^[-*•]\s+(.*)$/) ?? line.match(/^\d+[.)]\s+(.*)$/);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const text = heading[2].replace(/\*\*/g, '');
      blocks.push(
        level <= 2 ? (
          <h3 key={`h-${key++}`}>{text}</h3>
        ) : (
          <h4 key={`h-${key++}`}>{text}</h4>
        )
      );
    } else if (bullet) {
      list.push(bullet[1]);
    } else if (!line) {
      flushList();
    } else {
      flushList();
      blocks.push(<p key={`p-${key++}`}>{inline(line, `p-${key}`)}</p>);
    }
  }
  flushList();
  return <>{blocks}</>;
}

export function UpdatePopup() {
  const updater = useStore((s) => s.updater);
  const open = useStore((s) => s.updaterPopupOpen);
  const dismiss = useStore((s) => s.dismissUpdatePopup);
  const appVersion = useStore((s) => s.appVersion);
  const [installing, setInstalling] = useState(false);
  const installRef = useRef<HTMLButtonElement>(null);

  const visible = open && updater.status === 'ready' && !!updater.next;

  useEffect(() => {
    if (!visible) {
      setInstalling(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => installRef.current?.focus(), 120);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(t);
    };
  }, [visible, dismiss]);

  const install = () => {
    if (installing) return;
    setInstalling(true);
    window.wavy.updaterInstall();
  };

  const openRelease = () => {
    const url = updater.releaseUrl ?? updater.assetUrl;
    if (url) window.wavy.openExternal?.(url);
  };

  const date = fmtDate(updater.releaseDate);
  const size = fmtSize(updater.assetSize);
  const assetName = updater.assetName ?? (updater.next ? `Wavy-Setup-${updater.next}.exe` : null);
  const hasNotes = !!updater.notes?.trim();

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="upd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onClick={dismiss}
        >
          <motion.section
            className="upd-card"
            role="dialog"
            aria-modal="true"
            aria-label={`Wavy v${updater.next} is ready to install`}
            initial={{ opacity: 0, y: 22, scale: 0.965 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.975 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26, mass: 0.9 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="upd-glow" aria-hidden="true" />
            <button type="button" className="upd-close" aria-label="Later" onClick={dismiss}>
              <Icon name="close" size={15} />
            </button>

            <header className="upd-hero">
              <div className="upd-logo-tile">
                <img src={logoMark} alt="" draggable={false} />
              </div>
              <div className="upd-hero-text">
                <span className="upd-kicker">Update ready to install</span>
                <h2 className="upd-title">
                  Wavy v{updater.next}
                  {appVersion && appVersion !== '0.0.0' && <span className="upd-from">from v{appVersion}</span>}
                </h2>
                <p className="upd-sub">
                  Downloaded and ready. Look over what changed — nothing installs until you restart Wavy.
                </p>
                <div className="upd-meta">
                  {date && <span className="upd-meta-chip">Released {date}</span>}
                  {size && <span className="upd-meta-chip">{size} installer</span>}
                  <span className="upd-meta-chip">GitHub Release</span>
                </div>
              </div>
            </header>

            <div className="upd-file">
              <span className="upd-file-icon">
                <Icon name="download" size={17} />
              </span>
              <span className="upd-file-text">
                <span className="upd-file-name">{assetName}</span>
                <small>{size ? `${size} · ` : ''}Windows installer from the GitHub release</small>
              </span>
              {(updater.releaseUrl || updater.assetUrl) && (
                <button type="button" className="upd-file-link" onClick={openRelease}>
                  <span>View release</span>
                  <Icon name="external" size={13} />
                </button>
              )}
            </div>

            <div className="upd-notes-zone">
              <span className="upd-notes-label">What's new</span>
              <div className="upd-notes">
                {hasNotes ? (
                  <ReleaseNotes body={updater.notes!} />
                ) : (
                  <p className="upd-notes-empty">
                    This release doesn't include written notes yet. You can read the commit history on the
                    GitHub release page.
                  </p>
                )}
              </div>
            </div>

            <footer className="upd-actions">
              <span className="upd-note">Choosing “Later” still applies the update when you quit Wavy.</span>
              <span className="upd-buttons">
                <button type="button" className="upd-btn" onClick={dismiss} disabled={installing}>
                  Later
                </button>
                <button
                  type="button"
                  ref={installRef}
                  className="upd-btn upd-btn-primary"
                  onClick={install}
                  disabled={installing}
                >
                  <Icon name="download" size={14} />
                  {installing ? 'Restarting…' : 'Install & restart'}
                </button>
              </span>
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
