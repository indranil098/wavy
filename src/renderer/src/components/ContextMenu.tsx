import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import type { Track } from '../../../shared/types';
import { trackThumb } from '../../../shared/thumbs';
import { useStore } from '../store';
import { Artwork } from './Artwork';
import { Icon } from './Icons';

/**
 * One menu host for the whole app. Rows and cards request a menu with a
 * viewport anchor; the panel renders in a portal, so no shelf overflow or
 * transformed player can clip it. Only one exists at a time.
 *
 * The same target drives the three-dot buttons and right-click, which keeps
 * the actions (and their keyboard order) identical everywhere.
 */

export interface CollectionMenuTarget {
  id: string;
  kind: 'album' | 'playlist' | 'artist';
  title: string;
  subtitle: string;
  thumb?: string;
  artistId?: string;
  artistName?: string;
}

export interface MenuAnchor {
  left: number;
  right: number;
  top: number;
  bottom: number;
  x: number;
  y: number;
  /** right means the menu's right edge lines up with a button's right edge */
  align: 'left' | 'right';
}

export interface TrackMenuOptions {
  queueIndex?: number;
  nowPlaying?: boolean;
  source?: string;
  onClose?: () => void;
}

type MenuTarget =
  | { kind: 'track'; track: Track; queueIndex?: number; nowPlaying?: boolean }
  | { kind: 'collection'; item: CollectionMenuTarget };

interface MenuRequest {
  target: MenuTarget;
  anchor: MenuAnchor;
  source?: string;
  onClose?: () => void;
  id: number;
}

type MenuOpenDetail = Omit<MenuRequest, 'id'>;

const OPEN_EVENT = 'wavy:context-menu';
const CLOSE_EVENT = 'wavy:context-menu-close';

/** "Add to playlist" needs its own surface, so the menu just announces intent. */
export const ADD_TO_PLAYLIST_EVENT = 'wavy:add-to-playlist';
export interface AddToPlaylistDetail {
  track: Track;
}

export function anchorFromEvent(e: { clientX: number; clientY: number }): MenuAnchor {
  return {
    left: e.clientX,
    right: e.clientX,
    top: e.clientY,
    bottom: e.clientY,
    x: e.clientX,
    y: e.clientY,
    align: 'left'
  };
}

export function anchorFromRect(rect: DOMRect): MenuAnchor {
  return {
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
    x: rect.right,
    y: rect.bottom,
    align: 'right'
  };
}

export function openTrackMenu(track: Track, anchor: MenuAnchor, options: TrackMenuOptions = {}): void {
  const detail: MenuOpenDetail = {
    target: { kind: 'track', track, queueIndex: options.queueIndex, nowPlaying: options.nowPlaying },
    anchor,
    source: options.source,
    onClose: options.onClose
  };
  window.dispatchEvent(new CustomEvent<MenuOpenDetail>(OPEN_EVENT, { detail }));
}

export function openCollectionMenu(item: CollectionMenuTarget, anchor: MenuAnchor, options: TrackMenuOptions = {}): void {
  const detail: MenuOpenDetail = {
    target: { kind: 'collection', item },
    anchor,
    source: options.source,
    onClose: options.onClose
  };
  window.dispatchEvent(new CustomEvent<MenuOpenDetail>(OPEN_EVENT, { detail }));
}

export function closeContextMenu(): void {
  window.dispatchEvent(new Event(CLOSE_EVENT));
}

interface MenuItem {
  key: string;
  label: string;
  icon: string;
  hint?: string;
  danger?: boolean;
  primary?: boolean;
  checked?: boolean;
  onSelect: () => void;
}

interface Position {
  left: number;
  top: number;
  above: boolean;
  origin: string;
}

function placeMenu(anchor: MenuAnchor, width: number, height: number): Position {
  const margin = 10;
  const gap = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let top = anchor.bottom + gap;
  let above = false;
  if (top + height > vh - margin) {
    const flipped = anchor.top - height - gap;
    if (flipped >= margin) {
      top = flipped;
      above = true;
    } else {
      top = Math.max(margin, vh - height - margin);
    }
  }

  let left = anchor.align === 'right' ? anchor.right - width : anchor.x;
  left = Math.min(Math.max(margin, left), Math.max(margin, vw - width - margin));

  return {
    left,
    top,
    above,
    origin: `${above ? 'bottom' : 'top'} ${anchor.align === 'right' ? 'right' : 'left'}`
  };
}

function nounOf(kind: CollectionMenuTarget['kind']): string {
  return kind === 'album' ? 'album' : kind === 'artist' ? 'artist' : 'playlist';
}

export function ContextMenuHost() {
  const [request, setRequest] = useState<MenuRequest | null>(null);
  const [pos, setPos] = useState<Position | null>(null);
  const [active, setActive] = useState(-1);
  const panelRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef<MenuRequest | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const seq = useRef(0);
  const itemsRef = useRef<MenuItem[]>([]);
  const activeRef = useRef(-1);
  activeRef.current = active;

  const playNext = useStore((s) => s.playNext);
  const addToQueue = useStore((s) => s.addToQueue);
  const playFromQueue = useStore((s) => s.playFromQueue);
  const startRadio = useStore((s) => s.startRadio);
  const openCollection = useStore((s) => s.openCollection);
  const playCollectionItem = useStore((s) => s.playCollectionItem);
  const toggleLikeTrack = useStore((s) => s.toggleLikeTrack);
  const removeFromQueue = useStore((s) => s.removeFromQueue);
  const likes = useStore((s) => s.likes);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const view = useStore((s) => s.view);
  const expanded = useStore((s) => s.expanded);
  const shortcutsOpen = useStore((s) => s.shortcutsOpen);
  const authed = useStore((s) => s.auth.authed);
  const accountPlaylists = useStore((s) => s.accountPlaylists);

  const close = useCallback(() => {
    const current = requestRef.current;
    if (!current) return;
    requestRef.current = null;
    setRequest(null);
    setActive(-1);
    current.onClose?.();
    const focus = lastFocus.current;
    lastFocus.current = null;
    if (focus && document.contains(focus)) {
      requestAnimationFrame(() => focus.focus({ preventScroll: true }));
    }
  }, []);

  const run = useCallback(
    (item: MenuItem) => {
      close();
      item.onSelect();
    },
    [close]
  );
  const runRef = useRef(run);
  runRef.current = run;

  // A menu is local to the page state it was opened in.
  useEffect(() => {
    if (requestRef.current) close();
  }, [view, expanded, shortcutsOpen, close]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<MenuOpenDetail>).detail;
      if (!detail) return;
      const previous = requestRef.current;
      if (previous) previous.onClose?.();
      lastFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const next: MenuRequest = { ...detail, id: ++seq.current };
      requestRef.current = next;
      setRequest(next);
      setPos(null);
      setActive(-1);
    };
    const onClose = () => close();
    window.addEventListener(OPEN_EVENT, onOpen as EventListener);
    window.addEventListener(CLOSE_EVENT, onClose);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen as EventListener);
      window.removeEventListener(CLOSE_EVENT, onClose);
    };
  }, [close]);

  useLayoutEffect(() => {
    if (!request) return;
    const el = panelRef.current;
    if (!el) return;
    setPos(placeMenu(request.anchor, el.offsetWidth, el.offsetHeight));
  }, [request]);

  useEffect(() => {
    if (!request) return;
    const id = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [request]);

  useEffect(() => {
    if (!request) return;

    const onDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && panelRef.current?.contains(target)) return;
      // the three-dot owns its own toggle; closing here would make it reopen
      if (target instanceof Element && target.closest('.track-menu-btn')) return;
      close();
    };

    const step = (delta: number) => {
      const count = itemsRef.current.length;
      if (!count) return;
      setActive((current) => {
        if (current < 0) return delta > 0 ? 0 : count - 1;
        return (current + delta + count) % count;
      });
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        step(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActive(e.key === 'Home' ? 0 : itemsRef.current.length - 1);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const item = itemsRef.current[activeRef.current];
        if (item) runRef.current(item);
      }
    };

    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      close();
    };
    const onResize = () => close();

    window.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [request, close]);

  const target = request?.target;
  const groups: MenuItem[][] = [];
  let header: { art?: string; kicker: string; title: string; sub?: string; circle?: boolean } | null = null;

  if (target?.kind === 'track') {
    const track = target.track;
    const current = currentId === track.videoId;
    const liked = !!likes[track.videoId];

    header = {
      art: trackThumb(track),
      kicker: current ? 'Now playing' : 'Song',
      title: track.title,
      sub: track.author
    };

    // The menu describes what can happen to *this* occurrence of the song.
    // A row that is already playing has no use for "Play next" or "Add to
    // queue" — that either duplicates it or does nothing. A row already in
    // the queue gets "Play now"; a row outside the queue gets the queue adds.
    if (!current && target.queueIndex !== undefined) {
      groups.push([
        {
          key: 'play-now',
          label: 'Play now',
          icon: 'play',
          primary: true,
          onSelect: () => playFromQueue(target.queueIndex!)
        }
      ]);
    } else if (!current) {
      groups.push([
        { key: 'next', label: 'Play next', icon: 'next', onSelect: () => playNext(track) },
        { key: 'queue', label: 'Add to queue', icon: 'plus', onSelect: () => addToQueue(track) }
      ]);
    }

    const links: MenuItem[] = [
      {
        key: 'like',
        label: liked ? 'Unlike' : 'Like',
        icon: 'heart',
        checked: liked,
        onSelect: () => toggleLikeTrack(track)
      }
    ];
    // only offered when there is somewhere to put it
    if (authed && accountPlaylists.length) {
      links.push({
        key: 'add-playlist',
        label: 'Add to playlist',
        icon: 'plus',
        onSelect: () =>
          window.dispatchEvent(
            new CustomEvent<AddToPlaylistDetail>(ADD_TO_PLAYLIST_EVENT, { detail: { track } })
          )
      });
    }
    if (track.authorId) {
      links.push({
        key: 'artist',
        label: 'Go to artist',
        icon: 'person',
        onSelect: () =>
          openCollection({
            id: track.authorId!,
            kind: 'artist',
            title: track.author,
            subtitle: 'Artist'
          })
      });
    }
    if (track.album && track.albumId) {
      links.push({
        key: 'album',
        label: 'Go to album',
        icon: 'disc',
        onSelect: () =>
          openCollection({
            id: track.albumId!,
            kind: 'album',
            title: track.album!,
            subtitle: 'Album'
          })
      });
    }
    groups.push(links);
    groups.push([{ key: 'radio', label: 'Start radio', icon: 'radio', onSelect: () => startRadio(track) }]);

    if (target.queueIndex !== undefined) {
      groups.push([
        {
          key: 'remove',
          label: 'Remove from queue',
          icon: 'trash',
          danger: true,
          onSelect: () => removeFromQueue(target.queueIndex!)
        }
      ]);
    }
  } else if (target?.kind === 'collection') {
    const item = target.item;
    header = {
      art: item.thumb,
      kicker: item.kind === 'album' ? 'Album' : item.kind === 'artist' ? 'Artist' : 'Playlist',
      title: item.title,
      sub: item.subtitle,
      circle: item.kind === 'artist'
    };

    groups.push([
      {
        key: 'play',
        label: 'Play',
        icon: 'play',
        primary: true,
        onSelect: () => void playCollectionItem(item, 'play')
      },
      {
        key: 'shuffle',
        label: 'Shuffle',
        icon: 'shuffle',
        onSelect: () => void playCollectionItem(item, 'shuffle')
      }
    ]);

    const links: MenuItem[] = [
      {
        key: 'open',
        label: `Open ${nounOf(item.kind)}`,
        icon: 'arrowRight',
        onSelect: () => openCollection(item)
      }
    ];
    if (item.kind !== 'artist' && item.artistId) {
      links.push({
        key: 'artist',
        label: 'Go to artist',
        icon: 'person',
        onSelect: () =>
          openCollection({
            id: item.artistId!,
            kind: 'artist',
            title: item.artistName ?? 'Artist',
            subtitle: 'Artist'
          })
      });
    }
    groups.push(links);
    groups.push([
      {
        key: 'radio',
        label: 'Start radio',
        icon: 'radio',
        onSelect: () => void playCollectionItem(item, 'radio')
      }
    ]);
  }

  const flat = groups.flat();
  itemsRef.current = flat;

  let itemIndex = -1;

  return createPortal(
    <AnimatePresence>
      {request && (
        <motion.div
          key={request.id}
          ref={panelRef}
          className="context-menu"
          role="menu"
          aria-label={header?.title ?? 'Actions'}
          aria-activedescendant={active >= 0 ? `context-menu-item-${active}` : undefined}
          tabIndex={-1}
          onContextMenu={(e) => e.preventDefault()}
          style={
            {
              left: pos?.left ?? request.anchor.x,
              top: pos?.top ?? request.anchor.y,
              transformOrigin: pos?.origin,
              visibility: pos ? 'visible' : 'hidden'
            } as CSSProperties
          }
          initial={{ opacity: 0, scale: 0.95, y: pos?.above ? 4 : -5 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
          transition={{ type: 'spring', stiffness: 440, damping: 34, mass: 0.65 }}
        >
          {header && (
            <div className="context-menu-head">
              {header.art ? (
                <Artwork
                  displayWidth={44}
                  className={`context-menu-art ${header.circle ? 'is-circle' : ''}`}
                  src={header.art}
                  eager
                />
              ) : (
                <span className="context-menu-art is-empty" aria-hidden="true">
                  <Icon name="disc" size={18} />
                </span>
              )}
              <span className="context-menu-headtext">
                <span className="context-menu-kicker">{header.kicker}</span>
                <span className="context-menu-title" title={header.title}>
                  {header.title}
                </span>
                {header.sub && <span className="context-menu-sub">{header.sub}</span>}
              </span>
            </div>
          )}

          {groups.map((group, groupIndex) => (
            <Fragment key={groupIndex}>
              {groupIndex > 0 && <div className="context-menu-sep" role="separator" />}
              <div className="context-menu-group" role="group">
                {group.map((item) => {
                  itemIndex += 1;
                  const index = itemIndex;
                  return (
                    <button
                      key={item.key}
                      id={`context-menu-item-${index}`}
                      type="button"
                      role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                      aria-checked={item.checked}
                      className={[
                        'context-menu-item',
                        active === index ? 'is-active' : '',
                        item.danger ? 'is-danger' : '',
                        item.primary ? 'is-primary' : '',
                        item.checked ? 'is-checked' : ''
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{ '--i': index } as CSSProperties}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => run(item)}
                    >
                      <span className="context-menu-icon">
                        <Icon name={item.icon} size={16} />
                      </span>
                      <span className="context-menu-label">{item.label}</span>
                      {item.checked && (
                        <span className="context-menu-check" aria-label="Liked">
                          <Icon name="heart" size={12} />
                        </span>
                      )}
                      {item.hint && <span className="context-menu-hint">{item.hint}</span>}
                    </button>
                  );
                })}
              </div>
            </Fragment>
          ))}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
