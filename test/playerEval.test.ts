import { describe, expect, it } from 'vitest';
import { evaluatePlayerScript } from '../src/main/providers/playerEval';

// youtubei.js contract (core/Player.js): every eval receives the extractor's
// FULL script (all definitions) plus an appended processor ending in
// `return process(...)`, and the eval's value must be that returned object.
describe('playerEval sandbox', () => {
  it('returns the processor value (what youtubei expects)', () => {
    expect(evaluatePlayerScript('function p(x) { return x + 1; }\nreturn p(41);')).toBe(42);
    expect(evaluatePlayerScript('return ({ sig: "abc", n: "xyz" });')).toEqual({ sig: 'abc', n: 'xyz' });
  });

  it('runs a youtubei-shaped script: definitions plus appended return processor', () => {
    const output = [
      'function decipher1(s) { return s.split("").reverse().join(""); }',
      'function process(sig, n) { return { sig: decipher1(sig), n: n }; }',
      'return process("abc", "n1");'
    ].join('\n');
    expect(evaluatePlayerScript(output)).toEqual({ sig: 'cba', n: 'n1' });
  });

  it('refuses code generation inside the context', () => {
    const viaEval = evaluatePlayerScript(
      "return (() => { try { return eval('1 + 1'); } catch { return 'blocked'; } })();"
    );
    expect(viaEval).toBe('blocked');
    const viaFunction = evaluatePlayerScript(
      "return (() => { try { return Function('return 1')(); } catch { return 'blocked'; } })();"
    );
    expect(viaFunction).toBe('blocked');
  });

  it('offers no path to the host realm', () => {
    expect(() =>
      evaluatePlayerScript("return ({}).constructor.constructor('return process.version')();")
    ).toThrow();
    expect(evaluatePlayerScript('return typeof process;')).toBe('undefined');
    expect(evaluatePlayerScript('return typeof require;')).toBe('undefined');
  });

  it('times out a runaway script instead of hanging main', () => {
    expect(() => evaluatePlayerScript('while (true) {}', 200)).toThrow();
  });
});
