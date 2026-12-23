import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

function sha256(text: string): string {
  return `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;
}

function cspHashes(html: string): string[] {
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/i)?.[1] ?? '';
  return [...csp.matchAll(/'(sha256-[^']+)'/g)].map((m) => m[1]);
}

function inlineHashes(html: string, tag: 'script' | 'style'): string[] {
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out: string[] = [];
  for (const m of html.matchAll(re)) {
    if (tag === 'script' && /\bsrc\s*=/i.test(m[1])) continue;
    if (!m[2].trim()) continue;
    out.push(sha256(m[2]));
  }
  return out;
}

describe('website CSP hashes', () => {
  it('index.html permits every inline script and carries no stale hash', () => {
    const html = read('../web/index.html');
    const inline = new Set(inlineHashes(html, 'script'));
    const csp = new Set(cspHashes(html));
    expect(inline.size).toBeGreaterThan(0);
    expect([...csp].sort()).toEqual([...inline].sort());
  });

  it('credits.html permits its inline style and carries no stale hash', () => {
    const html = read('../web/credits.html');
    const inline = new Set(inlineHashes(html, 'style'));
    const csp = new Set(cspHashes(html));
    expect(inline.size).toBeGreaterThan(0);
    expect([...csp].sort()).toEqual([...inline].sort());
  });
});

describe('website headers and deploy ignore rules', () => {
  it('ships security headers for every path', () => {
    const headers = read('../web/_headers');
    expect(headers).toMatch(/^\/\*/m);
    expect(headers).toMatch(/frame-ancestors 'none'/);
    expect(headers).toMatch(/X-Content-Type-Options:\s*nosniff/i);
    expect(headers).toMatch(/X-Frame-Options:\s*DENY/i);
    expect(headers).toMatch(/Referrer-Policy:/i);
  });

  it('keeps drafts, tooling and demo pages out of the deployed asset tree', () => {
    const ignore = read('../web/.assetsignore');
    for (const entry of [
      'copy-draft.md',
      '.taste-skill',
      'wrangler.jsonc',
      'assets/**/demo.html',
      'assets/**/lab.html'
    ]) {
      expect(ignore, entry).toContain(entry);
    }
  });
});
