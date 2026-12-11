import fs from 'node:fs';
import path from 'node:path';
import { readSflx, type SflxManifest } from './archive';

const MAX_BYTES = 8 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20_000;

export interface InstalledPackage {
 file: string;
 manifest: SflxManifest;
}

function isZip(buf: Buffer): boolean {
 return buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
}

async function download(source: string): Promise<Buffer> {
 const res = await fetch(source, {
  headers: { Accept: 'application/zip, application/octet-stream' },
  signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
 });
 if (!res.ok) throw new Error(`the download answered HTTP ${res.status}`);
 const size = Number(res.headers.get('content-length') ?? 0);
 if (size > MAX_BYTES) throw new Error('the package is larger than 8 MB');
 const buf = Buffer.from(await res.arrayBuffer());
 if (buf.length > MAX_BYTES) throw new Error('the package is larger than 8 MB');
 return buf;
}

/**
 * Install a `.sflx` package from a download link or a local file.
 *
 * The archive is validated before a byte is written, so a broken download never
 * leaves a half-installed package in Settings.
 */
export async function installSflx(source: string, dir: string): Promise<InstalledPackage> {
 const raw = (source ?? '').trim();
 if (!raw) throw new Error('Paste the .sflx download link or a path to the file.');

 let buf: Buffer | null = null;
 if (/^file:\/\//i.test(raw)) {
  const { fileURLToPath } = await import('node:url');
  const local = fileURLToPath(raw);
  if (!fs.existsSync(local)) throw new Error('that file does not exist');
  buf = fs.readFileSync(local);
 } else if (/^https?:\/\//i.test(raw)) {
  buf = await download(raw);
 } else if (fs.existsSync(raw)) {
  buf = fs.readFileSync(raw);
 } else {
  throw new Error('Paste the .sflx download link or a path to the file.');
 }

 if (!isZip(buf)) throw new Error('that is not a .sflx package (no zip header)');
 const { manifest } = readSflx(buf);

 const id = (manifest.id ?? manifest.name ?? path.basename(raw, '.sflx'))
  .replace(/[^a-z0-9._-]+/gi, '-')
  .slice(0, 80) || 'package';
 fs.mkdirSync(dir, { recursive: true });
 const file = path.join(dir, `${id}.sflx`);
 fs.writeFileSync(file, buf);

 // a stale copy under another name from an earlier install is dead weight
 for (const entry of fs.readdirSync(dir)) {
  if (!entry.endsWith('.sflx') || entry === path.basename(file)) continue;
  try {
   const other = readSflx(fs.readFileSync(path.join(dir, entry)));
   if ((other.manifest.id ?? other.manifest.name) === (manifest.id ?? manifest.name)) {
    fs.rmSync(path.join(dir, entry), { force: true });
   }
  } catch {
   /* a broken leftover is not this install's problem */
  }
 }
 return { file, manifest };
}
