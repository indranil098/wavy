import { motion } from 'framer-motion';
import { useStore } from '../store';
import { Icon } from './Icons';

export function MiniPlayer() {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
  const playing = useStore((s) => s.playing);
  const loading = useStore((s) => s.loading);
  const toggle = useStore((s) => s.toggle);
  const next = useStore((s) => s.next);
  const setExpanded = useStore((s) => s.setExpanded);

  const track = queue[index];
  if (!track) return null;

  return (
    <motion.div
      layoutId="player-shell"
      className="mini"
      transition={{ type: 'spring', damping: 24, stiffness: 260 }}
      onClick={() => setExpanded(true)}
    >
      <motion.img
        layoutId="artwork"
        className="mini-art"
        src={track.thumb}
        alt=""
        draggable={false}
        transition={{ type: 'spring', damping: 24, stiffness: 260 }}
      />
      <div className="mini-meta">
        <motion.span layout="position" className="mini-title">
          {track.title}
        </motion.span>
        <motion.span layout="position" className="mini-author">
          {track.author}
        </motion.span>
      </div>
      <button
        className="ctl"
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
      >
        <Icon name={playing ? 'pause' : 'play'} size={20} />
      </button>
      <button
        className="ctl ctl-dim"
        aria-label="Next"
        onClick={(e) => {
          e.stopPropagation();
          next();
        }}
      >
        <Icon name="next" size={18} />
      </button>
    </motion.div>
  );
}
