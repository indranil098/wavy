/*
 * A room code is the whole invitation. Six characters off an alphabet with no
 * 0, 1, 5 or I in it, so a code read out loud, typed off a phone screen or
 * pasted into a chat never turns an O into a zero or an l into a one. The cast
 * hits exactly 32 symbols, which is also a whole number of bits — a UUID's
 * first 30 bits pick a uniform code with no modulo bias in the mix.
 */

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNOPQRSTUVWXYZ2346789';
export const ROOM_CODE_LENGTH = 6;

/**
 * The confusables a person actually types, folded onto the symbol meant. The
 * alphabet drops 0 1 5 and I, so those four land on the letter they look like.
 */
const FOLD: Record<string, string> = {
  0: 'O',
  1: 'L',
  5: 'S',
};

/** CSPRNG uniform in [0, 1). The code is a room's only secret, so the
 * default source is crypto-grade (32 divides 2^32: no modulo bias). */
function cryptoRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
}

export function generateRoomCode(random: () => number = cryptoRandom): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const pick = Math.max(0, Math.min(31, Math.floor(random() * 32)));
    out += ROOM_CODE_ALPHABET[pick];
  }
  return out;
}

/**
 * Whatever arrived from a paste, a keystroke or a link, reduced to the form
 * the relay is addressed by: upper case, confusables folded, everything else
 * a code can never contain dropped. Returns '' when nothing usable is left.
 */
export function normalizeRoomCode(input: string): string {
  const folded = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  let out = '';
  for (const ch of folded) {
    const mapped = FOLD[ch] ?? ch;
    if (ROOM_CODE_ALPHABET.includes(mapped)) out += mapped;
    if (out.length === ROOM_CODE_LENGTH) break;
  }
  return out;
}

export function isRoomCode(input: string): boolean {
  const code = normalizeRoomCode(input);
  return code.length === ROOM_CODE_LENGTH;
}

/** What goes on screen and into the clipboard: K7M-2QX. */
export function formatRoomCode(code: string): string {
  const clean = normalizeRoomCode(code);
  return clean.length > 3 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
}

/**
 * The shared secret every peer in the room derives from the code, so the
 * public relay only ever sees opaque topics and a listener who did not get the
 * code cannot even discover the room. Salted with the app id so a Wavy code can
 * never collide with another Trystero app's six-character room.
 */
export function roomPassword(code: string): string {
  return `wavy-room:v1:${normalizeRoomCode(code)}`;
}
