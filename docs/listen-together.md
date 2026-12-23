# Listen together

Listening together is a temporary, serverless room that Wavy opens when one person shares a six-character code. There are no Wavy servers in the path: the people in the room connect directly over WebRTC, and the only third parties involved are public Nostr relays that carry the tiny connection handshake.

## What already exists

| Product | How it works | Limit |
| --- | --- | --- |
| Spotify Jam | Host-authoritative room; guests join from the app or a link. Spotify's servers keep the shared state. | 32 |
| Apple SharePlay | System-level FaceTime sessions; Apple keeps the media clocks in sync. | Session-bound |
| YouTube Music | No native jam / synchronized room. People share links; playback is independent. | — |
| Web-based 'listen together' sites | WebRTC data channels plus a public signaling service. Each listener's browser streams the audio itself. | Usually 2–10 |

Sources: [Spotify Jam](https://support.spotify.com/us/article/jam/), [SharePlay](https://support.apple.com/en-us/108806), [Trystero](https://github.com/dmotz/trystero), [Nostr](https://github.com/nostr-protocol/nostr), [WebRTC](https://webrtc.org/).

The pattern used by the serverless tools is the one that fits Wavy: WebRTC data channels for room traffic and public relays only to introduce peers. Audio never crosses the wire from one listener to another.

## What Wavy does

- **Temporary room.** Six characters from an alphabet without `0`, `1` and `5`, shown as `ABC-DEF`. Joining the same code on another desktop joins the same room. The code can be copied from the room card and pasted into the join field.
- **Direct peer transport.** `trystero` joins `wavy-room-<code>` over public Nostr relays with a room password derived from the code. That password is an admission check, not encryption of the media. WebRTC's own DTLS encryption protects transport.
- **Four listeners.** The relay rejects the fifth peer with `room-full`; Wavy reports it plainly instead of pretending the room exists.
- **Host-authoritative playback.** One listener is host. Every 2.5 s the host publishes the track, queue, index, play/pause state and playhead timestamp. Guests never seek their own way out of the room; transport commands go to the host and the host's next state brings everyone along.
- **Clock, not trust.** Guests ping the host, keep a window of round trips, and translate the host's timestamp onto their own clock using the fastest third of samples. Small drift is closed with a <=1.5% playback-rate nudge; a gap over 220 ms is a seek. A paused room holds its playhead.
- **Host handover.** If the host disappears, the remaining peers wait a short grace period and the lexicographically lowest user id takes the chair. A stale snapshot from the previous host cannot steal it back.
- **Shared stream policy.** While a room is open, every participant is forced onto the lossy YouTube stream and transitions are off. This keeps everyone on the same source and avoids a lossless upgrade pulling the room apart. The previous transition setting is restored when the room closes. Streaming source and transition controls are disabled while the room is live, with a line in Settings explaining why.

## Failure modes

- Relay unreachable: “Couldn’t reach the listening relays.”
- Room already at four: “That room already has four listeners — the limit is four.”
- Browser blocks autoplay on a guest: the room says playback was blocked and the first press of play is treated as a local resume, not a transport command.
- A guest who opens the room first has nothing to join yet; after the grace period the empty room becomes theirs.

## Files

- `src/renderer/src/room/code.ts` — code alphabet, normalization, password.
- `src/renderer/src/room/clock.ts` — ping/pong offset and RTT estimate.
- `src/renderer/src/room/playhead.ts` — expected playhead, drift correction, host election.
- `src/renderer/src/room/protocol.ts` — messages, snapshots, sanitizing, queue keys.
- `src/renderer/src/room/engine.ts` — trystero transport, host/guest loops, policy and intent gate.
- `src/renderer/src/components/ListenTogether.tsx` — room sheet.
- `test/roomCode.test.ts`, `test/roomSync.test.ts`, `test/roomProtocol.test.ts` — pure room logic.

## Not in this pass

- Mobile / Android. The Android app was removed from this tree; Listen Together is desktop-only.
- Account-backed persistence. A room lives only as long as the desktop app and the code holder keep it open.
- A private relay deployment. Wavy currently uses the default public Nostr relays; self-hosting a relay is the next step for a fully private deployment.
