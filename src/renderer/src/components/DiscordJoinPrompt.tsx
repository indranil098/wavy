import { useStore } from '../store';
import { Icon } from './Icons';

/**
 * A friend clicked Join/Ask-to-Join on the Discord presence. Discord has
 * already asked us (an authenticated RPC event); this card is the answer
 * surface — letting them in invites them straight into the room/track.
 */
export function DiscordJoinPrompt() {
  const request = useStore((s) => s.discordJoinRequest);
  const reply = useStore((s) => s.replyDiscordJoin);
  if (!request) return null;
  return (
    <div className="discord-join-prompt" role="dialog" aria-label="Discord join request">
      <span className="discord-join-prompt__icon" aria-hidden="true">
        <Icon name="link" size={16} />
      </span>
      <div className="discord-join-prompt__text">
        <strong>{request.username}</strong>
        <span>wants to join your session on Discord</span>
      </div>
      <div className="discord-join-prompt__actions">
        <button type="button" className="ghost-btn" onClick={() => reply(false)}>
          Deny
        </button>
        <button type="button" className="ghost-btn" onClick={() => reply(true)}>
          Let them in
        </button>
      </div>
    </div>
  );
}
