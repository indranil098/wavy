import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { needsSignedSession, readSflx } from '../src/main/sflx/archive';
import { openSflx } from '../src/main/sflx/runtime';

/** Build the smallest zip a `.sflx` package can be, deflated, like the real ones. */
function zip(files: Record<string, string>): Buffer {
 const locals: Buffer[] = [];
 const centrals: Buffer[] = [];
 let offset = 0;
 for (const [name, text] of Object.entries(files)) {
  const nameBuf = Buffer.from(name, 'utf8');
  const raw = Buffer.from(text, 'utf8');
  const data = deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  locals.push(local, nameBuf, data);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, nameBuf);
  offset += 30 + nameBuf.length + data.length;
 }
 const directory = Buffer.concat(centrals);
 const end = Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50, 0);
 end.writeUInt16LE(Object.keys(files).length, 8);
 end.writeUInt16LE(Object.keys(files).length, 10);
 end.writeUInt32LE(directory.length, 12);
 end.writeUInt32LE(offset, 16);
 return Buffer.concat([...locals, directory, end]);
}

const MANIFEST = { id: 'plug.test', name: 'Plugin', version: '1.0.0', type: ['download_provider'] };
const io = {
 httpGet: () => ({ ok: false, statusCode: 0, body: '' }),
 httpPost: () => ({ ok: false, statusCode: 0, body: '' }),
 log: () => undefined
};

describe('sflx packages', () => {
 it('reads the manifest and code out of the archive', () => {
  const buf = zip({ 'manifest.json': JSON.stringify(MANIFEST), 'index.js': 'var a = 1;' });
  const out = readSflx(buf);
  expect(out.manifest.id).toBe('plug.test');
  expect(out.code).toContain('var a = 1;');
 });

 it('refuses anything that is not a package', () => {
  expect(() => readSflx(Buffer.from('not a zip at all'))).toThrow(/not an? \.?sflx/i);
  expect(() => readSflx(zip({ 'readme.txt': 'hi' }))).toThrow(/manifest/i);
 });

 it('spots a package that needs the signed session', () => {
  expect(needsSignedSession({ requiredRuntimeFeatures: ['signedSession@3'] })).toBe(true);
  expect(needsSignedSession({ requiredRuntimeFeatures: ['preparedContext@1'] })).toBe(false);
 });

 it('runs package code that cannot see Node', () => {
  const code = [
   'registerExtension({',
   ' searchTracks: function (q) { return [{ id: "x1", name: q, artists: "A", duration_ms: 1000 }]; },',
   ' getDownloadUrl: function (id) { return { success: true, url: "https://cdn.test/" + id + ".flac" }; }',
   '});'
  ].join(String.fromCharCode(10));
  const instance = openSflx(MANIFEST, code, io);
  expect(instance.search('Kesariya', 5)).toEqual([
   { id: 'x1', title: 'Kesariya', artist: 'A', album: undefined, durationMs: 1000, isrc: undefined }
  ]);
  expect(instance.resolveUrl('x1', 'LOSSLESS')).toBe('https://cdn.test/x1.flac');
 });

 it('never resolves a url for a package that needs the signed session', () => {
  const code = [
   'registerExtension({',
   ' getDownloadUrl: function (id) { return { success: true, url: "https://cdn.test/" + id }; }',
   '});'
  ].join(String.fromCharCode(10));
  const instance = openSflx({ ...MANIFEST, requiredRuntimeFeatures: ['signedSession@3'] }, code, io);
  expect(instance.resolveUrl('x1', 'LOSSLESS')).toBeNull();
 });

 it('only answers http for hosts the manifest permits', () => {
  const code = [
   'registerExtension({',
   ' searchTracks: function () { return http.get("https://evil.test/x"); }',
   '});'
  ].join(String.fromCharCode(10));
  const instance = openSflx({ ...MANIFEST, permissions: { network: ['*.allowed.test'] } }, code, io);
  expect(instance.search('q', 1)).toEqual([]);
 });
});
