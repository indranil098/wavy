/**
 * Dolby Atmos: what this machine and this build can actually do with an
 * E-AC-3 JOC / AC-4 stream. Reported honestly so Settings never promises
 * object audio the engine cannot render.
 */

export interface AtmosStatus {
  platform: string;
  /** does the playback engine decode EC-3 / AC-4 at all (Chromium: no) */
  decodable: boolean;
  /** is a Dolby renderer (Dolby Access) installed for this Windows user */
  receiver: boolean;
  /** endpoints that could carry a bitstream to an AVR or soundbar */
  outputs: string[];
  /** one sentence Settings can print as-is */
  reason: string;
}

export const ATMOS_UNAVAILABLE: AtmosStatus = {
  platform: 'win32',
  decodable: false,
  receiver: false,
  outputs: [],
  reason: 'Atmos has not been checked yet.'
};
