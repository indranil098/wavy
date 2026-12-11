/**
 * A `.sflx` package is a ZIP with `manifest.json` and `index.js` inside — the
 * SpotiFLAC/Mornye add-on format. There is no ZIP dependency in this app, and
 * the format only needs the two stored or deflated entries, so this reads the
 * central directory directly instead of pulling in a library.
 */
import { inflateRawSync } from 'node:zlib';

export interface SflxManifest {
 id?: string;
 name?: string;
 version?: string;
 description?: string;
 type?: string[];
 requiredRuntimeFeatures?: string[];
 permissions?: { network?: string[] };
}

export interface SflxArchive {
 manifest: SflxManifest;
 code: string;
}

const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_CODE_BYTES = 4 * 1024 * 1024;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

function findEocd(buf: Buffer): number {
 // the comment after the record is at most 64 KB, so the record itself is near
 // the end of the file and never needs a full scan
 const start = Math.max(0, buf.length - 65557);
 for (let i = buf.length - 22; i >= start; i--) {
  if (buf.readUInt32LE(i) === EOCD_SIGNATURE) return i;
 }
 return -1;
}

/** Copy the bytes of one central-directory entry out of the archive. */
function readEntry(buf: Buffer, central: number): Buffer | null {
 const method = buf.readUInt16LE(central + 10);
 const compressedSize = buf.readUInt32LE(central + 20);
 const nameLength = buf.readUInt16LE(central + 28);
 const extraLength = buf.readUInt16LE(central + 30);
 const commentLength = buf.readUInt16LE(central + 32);
 const localOffset = buf.readUInt32LE(central + 42);
 if (localOffset + 30 > buf.length) return null;
 if (buf.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) return null;

 const localNameLength = buf.readUInt16LE(localOffset + 26);
 const localExtraLength = buf.readUInt16LE(localOffset + 28);
 const dataStart = localOffset + 30 + localNameLength + localExtraLength;
 if (dataStart + compressedSize > buf.length) return null;
 const data = buf.subarray(dataStart, dataStart + compressedSize);
 if (method === 0) return data;
 if (method === 8) {
  try {
   return inflateRawSync(data, { maxOutputLength: compressedSize * 200 + 1024 });
  } catch {
   return null;
  }
 }
 // anything else (bzip2, LZMA, zstd) is not worth supporting for two files
 void nameLength;
 void extraLength;
 void commentLength;
 return null;
}

/**
 * Read `manifest.json` and `index.js` out of a `.sflx` archive.
 *
 * Throws with a readable message for anything that is not one: the caller shows
 * it straight to the person who dropped the file in.
 */
export function readSflx(buf: Buffer): SflxArchive {
 if (buf.length > MAX_ARCHIVE_BYTES) throw new Error('package is larger than 8 MB');
 const eocd = findEocd(buf);
 if (eocd < 0) throw new Error('not a .sflx package (no zip directory)');

 const entries = buf.readUInt16LE(eocd + 10);
 const directoryOffset = buf.readUInt32LE(eocd + 16);
 if (entries === 0 || entries > 64) throw new Error('not a .sflx package (no files)');

 let central = directoryOffset;
 let manifestRaw: Buffer | null = null;
 let code: string | null = null;
 for (let i = 0; i < entries; i++) {
  if (central + 46 > buf.length || buf.readUInt32LE(central) !== CENTRAL_SIGNATURE) break;
  const nameLength = buf.readUInt16LE(central + 28);
  const extraLength = buf.readUInt16LE(central + 30);
  const commentLength = buf.readUInt16LE(central + 32);
  const name = buf.toString('utf8', central + 46, central + 46 + nameLength);
  const row = name.replace(/^\/+/, '');
  if (row === 'manifest.json' || row === 'index.js') {
   const data = readEntry(buf, central);
   if (data) {
    if (row === 'manifest.json') manifestRaw = data;
    else code = data.toString('utf8');
   }
  }
  central += 46 + nameLength + extraLength + commentLength;
 }

 if (!manifestRaw) throw new Error('package has no manifest.json');
 if (!code) throw new Error('package has no index.js');
 if (code.length > MAX_CODE_BYTES) throw new Error('package code is larger than 4 MB');

 let manifest: SflxManifest;
 try {
  manifest = JSON.parse(manifestRaw.toString('utf8')) as SflxManifest;
 } catch {
  throw new Error('package manifest.json is not valid JSON');
 }
 if (!manifest || typeof manifest !== 'object') throw new Error('package manifest.json is empty');
 return { manifest, code };
}

/** True when the package needs the host's attested session to reach its CDN. */
export function needsSignedSession(manifest: SflxManifest): boolean {
 return (manifest.requiredRuntimeFeatures ?? []).some((f) => /signedSession/i.test(f));
}
