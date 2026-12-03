import { describe, expect, it } from 'vitest';
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  formatRoomCode,
  generateRoomCode,
  isRoomCode,
  normalizeRoomCode,
  roomPassword,
} from '../src/renderer/src/room/code';

describe('room codes', () => {
  it('generates a code of the fixed length from the safe alphabet', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      for (const ch of code) expect(ROOM_CODE_ALPHABET).toContain(ch);
    }
  });

  it('never emits a character the alphabet dropped', () => {
    // 0 1 5 are exactly the three the cast leaves out
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[015]/);
    for (let i = 0; i < 200; i += 1) expect(generateRoomCode()).not.toMatch(/[015]/);
  });

  it('maps the whole random range onto the alphabet', () => {
    expect(generateRoomCode(() => 0)).toBe('AAAAAA');
    // the last cell is the 9; Math.random() never returns 1, but a rounding random
    // should clamp to the end rather than index past the alphabet
    const last = ROOM_CODE_ALPHABET[ROOM_CODE_ALPHABET.length - 1];
    expect(generateRoomCode(() => 0.9999999)).toBe(last.repeat(6));
    expect(generateRoomCode(() => 1)).toBe(last.repeat(6));
  });

  it('folds typing mistakes: zero, one and five onto their look-alikes', () => {
    // 0 → O, 1 → L, 5 → S; O L S are all in the alphabet, 0 1 5 and I are not
    expect(normalizeRoomCode('0I5')).toBe('OS');
    expect(normalizeRoomCode('1')).toBe('L');
    expect(normalizeRoomCode('7k3m2q')).toBe('7K3M2Q');
    expect(normalizeRoomCode('K7M-2QX')).toBe('K7M2QX');
    expect(normalizeRoomCode(' k7m 2qx ')).toBe('K7M2QX');
  });

  it('drops what a code can never contain instead of guessing', () => {
    expect(normalizeRoomCode('K7M!2Q#X')).toBe('K7M2QX');
    expect(normalizeRoomCode('')).toBe('');
    expect(normalizeRoomCode('----')).toBe('');
  });

  it('stops at six characters so a pasted sentence still lands on its code', () => {
    // J O I N M Y — the I drops out, so the room's name keeps only what a code can spell
    expect(normalizeRoomCode('join my room K7M2QX thanks')).toBe('JONMYR');
    expect(normalizeRoomCode('K7M2QXABC')).toBe('K7M2QX');
  });

  it('judges a code only when six usable characters arrived', () => {
    expect(isRoomCode('K7M2QX')).toBe(true);
    expect(isRoomCode('k7m-2qx')).toBe(true);
    expect(isRoomCode('K7M2Q')).toBe(false);
    expect(isRoomCode('')).toBe(false);
  });

  it('formats for reading and copies back into the same code', () => {
    expect(formatRoomCode('K7M2QX')).toBe('K7M-2QX');
    expect(formatRoomCode('k7m')).toBe('K7M');
    expect(normalizeRoomCode(formatRoomCode('K7M2QX'))).toBe('K7M2QX');
  });

  it('derives the same secret from the same code however it was typed', () => {
    expect(roomPassword('K7M2QX')).toBe(roomPassword('k7m-2qx'));
    expect(roomPassword('K7M2QX')).not.toBe(roomPassword('K7M2QY'));
  });
});
