import { Innertube, Platform } from 'youtubei.js';
Platform.shim.eval = async (data) => new Function(data.output)();
const client = await Innertube.create();
let feed = await client.music.getHomeFeed();
const all = [];
let guard = 0;
while (feed && guard++ < 8) {
  for (const s of feed.sections ?? []) {
    const title = s.header?.asString ?? s.header?.title?.toString?.() ?? '(none)';
    all.push(`${title} [${s.contents?.length ?? 0}]`);
  }
  if (!feed.has_continuation) break;
  feed = await feed.getContinuation();
}
console.log('ALL SHELVES:', all.join(' | '));
process.exit(0);
