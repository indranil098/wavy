/**
 * The Listen Together room's presence-relevant facts, mirrored here so the
 * store's Discord presence reporter can read them without importing the room
 * engine (which imports the store — a cycle). The engine keeps this updated
 * whenever the room UI store changes.
 */
export interface RoomPresenceInfo {
  code: string;
  live: boolean;
  members: number;
}

export const roomPresence: RoomPresenceInfo = { code: '', live: false, members: 0 };

export function setRoomPresence(next: Partial<RoomPresenceInfo>): void {
  Object.assign(roomPresence, next);
}
