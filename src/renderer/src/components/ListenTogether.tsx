import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Copy, LogOut, Radio, X } from 'lucide-react';
import { MAX_LISTENERS } from '../room/protocol';
import { formatRoomCode, isRoomCode, normalizeRoomCode } from '../room/code';
import { useRoom } from '../room/engine';
import { useStore } from '../store';
import { Icon } from './Icons';

/* Flat, deterministic avatars: the hue comes from the user id, so the same
 * friend is the same colour on every screen in the room. */
function hueFor(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) % 360;
  return hash;
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function latencyLabel(ms: number | null): string {
  if (ms === null) return 'Syncing…';
  if (ms <= 1) return 'Same room, no delay';
  return `${Math.round(ms)} ms round trip`;
}

function driftLabel(drift: number | null): string {
  if (drift === null) return 'Measuring…';
  const size = Math.abs(Math.round(drift));
  if (size <= 25) return 'In sync';
  return `${size} ms ${drift > 0 ? 'ahead' : 'behind'}`;
}

function RoomSeat({
  member,
  index,
}: {
  member: { userId: string; name: string; self: boolean; host: boolean };
  index: number;
}) {
  const hue = hueFor(member.userId);
  return (
    <li className="lt-seat" style={{ animationDelay: `${index * 45}ms` }}>
      <span
        className="lt-avatar"
        style={{ background: `hsl(${hue} 32% 27%)`, color: `hsl(${hue} 54% 84%)` }}
        aria-hidden="true"
      >
        {initialsFor(member.name)}
      </span>
      <span className="lt-seat-text">
        <span className="lt-seat-name">{member.name}</span>
        <span className="lt-seat-role">
          {member.host ? 'Host' : 'Listening'}
          {member.self ? ' · you' : ''}
        </span>
      </span>
      {member.host && (
        <span className="lt-badge">
          <Radio size={11} />
          Host
        </span>
      )}
    </li>
  );
}

function EmptySeat({ index }: { index: number }) {
  return (
    <li className="lt-seat is-open" style={{ animationDelay: `${index * 45}ms` }}>
      <span className="lt-avatar is-open" aria-hidden="true">
        <Icon name="plus" size={15} />
      </span>
      <span className="lt-seat-text">
        <span className="lt-seat-name">Open seat</span>
        <span className="lt-seat-role">Share the code to fill it</span>
      </span>
    </li>
  );
}

export function ListenTogether() {
  const open = useRoom((s) => s.open);
  const phase = useRoom((s) => s.phase);
  const role = useRoom((s) => s.role);
  const code = useRoom((s) => s.code);
  const members = useRoom((s) => s.members);
  const latency = useRoom((s) => s.latency);
  const drift = useRoom((s) => s.drift);
  const error = useRoom((s) => s.error);
  const copied = useRoom((s) => s.copied);
  const setOpen = useRoom((s) => s.setOpen);
  const create = useRoom((s) => s.create);
  const join = useRoom((s) => s.join);
  const leave = useRoom((s) => s.leave);
  const reset = useRoom((s) => s.reset);
  const copyCode = useRoom((s) => s.copyCode);
  const signedIn = useStore((s) => Boolean(s.auth.account));

  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const live = phase === 'live';
  const host = live && role === 'host';
  const shownCode = code ? formatRoomCode(code) : '';

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (phase === 'connecting') void leave();
      else setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, phase, leave, setOpen]);

  useEffect(() => {
    if (!open || live || phase === 'connecting') return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 120);
    return () => window.clearTimeout(id);
  }, [open, live, phase]);

  if (!open) return null;

  const submitJoin = () => {
    const normalized = normalizeRoomCode(draft);
    if (!isRoomCode(normalized)) {
      setDraftError('A room code is six letters or numbers — no dashes needed.');
      return;
    }
    setDraftError('');
    void join(normalized);
  };

  const close = () => setOpen(false);

  return (
    <div className="shortcut-backdrop lt-backdrop" role="presentation" onMouseDown={close}>
      <motion.section
        className="shortcut-sheet lt-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Listen together"
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', damping: 26, stiffness: 320, mass: 0.8 }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="shortcut-head">
          <div>
            <span className="queue-kicker">Listen together</span>
            <h2>
              {live
                ? host
                  ? 'Your room'
                  : 'In the room'
                : phase === 'connecting'
                  ? 'Opening a room'
                  : 'Same song, one room'}
            </h2>
          </div>
          <button className="queue-close" aria-label="Close listen together" onClick={close}>
            <X size={16} />
          </button>
        </header>

        {live && (
          <div className="lt-live">
            <div className="lt-code-card">
              <span className="lt-code-kicker">Room code</span>
              <span className="lt-code" aria-label={`Room code ${shownCode}`}>
                {shownCode}
              </span>
              <div className="lt-code-foot">
                <span className="lt-code-hint">Anyone with this code can join — up to four of you.</span>
                <button className={`lt-copy${copied ? ' is-copied' : ''}`} onClick={() => void copyCode()}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copied ? 'Copied' : 'Copy code'}</span>
                </button>
              </div>
            </div>

            <div className="lt-roster-head">
              <span>Listeners</span>
              <span className="lt-count">
                {members.length} of {MAX_LISTENERS}
              </span>
            </div>
            <ul className="lt-roster" role="list">
              {Array.from({ length: MAX_LISTENERS }, (_, index) => {
                const member = members[index];
                return member ? (
                  <RoomSeat key={member.userId} member={member} index={index} />
                ) : (
                  <EmptySeat key={`open-${index}`} index={index} />
                );
              })}
            </ul>

            <div className="lt-status">
              <span className="lt-status-item">
                <i className={`lt-dot${host || latency !== null ? ' is-on' : ''}`} />
                <span>{host ? 'You are hosting' : latencyLabel(latency)}</span>
              </span>
              <span className="lt-status-divider" aria-hidden="true" />
              <span className="lt-status-item">
                <Icon name="wave" size={13} />
                <span>{host ? 'Everyone follows your playhead' : driftLabel(drift)}</span>
              </span>
            </div>

            <p className="lt-note">
              <Icon name="people" size={14} />
              <span>
                Audio never travels between you. Every device streams the same track itself, so lossless and transitions
                are off for everyone while the room is live.
              </span>
            </p>

            <div className="lt-actions">
              <button className="lt-btn lt-btn-danger" onClick={() => void leave()}>
                <LogOut size={15} />
                <span>{host ? 'End room' : 'Leave room'}</span>
              </button>
              <button className="lt-btn" onClick={close}>
                Keep listening
              </button>
            </div>
          </div>
        )}

        {phase === 'connecting' && (
          <div className="lt-connecting" role="status">
            <div className="lt-pulse" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </div>
            <p>Reaching the listening relays…</p>
            <span className="lt-connecting-code">{shownCode}</span>
            <small>The code is the room. Nothing else needs a server.</small>
            <button className="lt-btn" onClick={() => void leave()}>
              Cancel
            </button>
          </div>
        )}

        {phase === 'idle' && (
          <div className="lt-idle">
            <p className="lt-lede">
              Play the same track on up to four devices. One person hosts, everyone follows, and the audio stays on each
              machine.
            </p>

            <button className="lt-create" onClick={() => void create()}>
              <span className="lt-create-icon">
                <Icon name="people" size={19} />
              </span>
              <span className="lt-create-text">
                <span>Start a room</span>
                <small>You host. Share the six-character code with up to three friends.</small>
              </span>
              <span className="lt-create-go" aria-hidden="true">
                →
              </span>
            </button>

            <div className="lt-or">
              <span>or join one</span>
            </div>

            <form
              className="lt-join"
              onSubmit={(event) => {
                event.preventDefault();
                submitJoin();
              }}
            >
              <label className="lt-join-label" htmlFor="lt-code-input">
                Room code
              </label>
              <div className="lt-join-row">
                <input
                  id="lt-code-input"
                  ref={inputRef}
                  className={`lt-input${draftError ? ' is-invalid' : ''}`}
                  value={draft}
                  onChange={(event) => {
                    const next = event.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, 6);
                    setDraft(next);
                    if (draftError) setDraftError('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    if (event.key === ' ') event.stopPropagation();
                  }}
                  placeholder="ABC-DEF"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  inputMode="text"
                  maxLength={7}
                  aria-invalid={Boolean(draftError)}
                  aria-describedby={draftError ? 'lt-code-error' : undefined}
                />
                <button className="lt-btn lt-btn-primary" type="submit" disabled={!draft.trim()}>
                  Join
                </button>
              </div>
              {draftError && (
                <p className="lt-error" id="lt-code-error">
                  {draftError}
                </p>
              )}
            </form>

            <p className="lt-note">
              <Icon name="wave" size={14} />
              <span>
                Everyone hears the same YouTube stream at the same moment. Lossless and transitions pause for the room
                and come back when you leave.
              </span>
            </p>
            {!signedIn && (
              <p className="lt-guest-note">You are listening as a guest — your name will show as Listener.</p>
            )}
          </div>
        )}

        {phase === 'error' && (
          <div className="lt-error-state" role="alert">
            <span className="lt-error-mark" aria-hidden="true">
              !
            </span>
            <h3>That room would not open</h3>
            <p>{error ?? 'The listening relays did not answer. Check your connection and try again.'}</p>
            <div className="lt-actions">
              <button className="lt-btn lt-btn-primary" onClick={reset}>
                Try again
              </button>
              <button className="lt-btn" onClick={close}>
                Not now
              </button>
            </div>
          </div>
        )}
      </motion.section>
    </div>
  );
}
