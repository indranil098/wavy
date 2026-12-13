import vm from 'node:vm';

/**
 * youtubei.js hands the signature/nsig decipher script it extracted from
 * Google's player CDN to `Platform.shim.eval`. That code is remote code,
 * and it used to run via `new Function` in the main process — full Node
 * privileges for whatever the player served that day.
 *
 * It now runs in an isolated `node:vm` context: a separate realm with no
 * host objects passed in, code generation (eval / Function / WebAssembly)
 * disabled inside it, and a hard timeout. Every eval receives the
 * extractor's full script (all definitions) plus an appended processor
 * whose final statement is `return process(...)`, so each call is
 * self-contained and runs inside a function scope — the `return` is
 * legal there, and the function's result is the `{ sig, n }` object
 * youtubei expects.
 *
 * Deliberately NOT injected: host globals like `URL` or `console`. Any
 * host object carries a path back to the host `Function` constructor,
 * which would walk straight out of the context. If a future player script
 * needs a web API, it gets a pure-JS implementation defined inside.
 */
const context: vm.Context = vm.createContext(Object.create(null), {
  codeGeneration: { strings: false, wasm: false },
  name: 'wavy-player'
});

export function evaluatePlayerScript(output: string, timeoutMs = 10_000): unknown {
  const wrapped = `(function () {\n${output}\n})()`;
  return vm.runInContext(wrapped, context, { timeout: timeoutMs, displayErrors: false });
}

/** Drop-in for the old `new Function(data.output)()` shim. */
export const playerEvalShim = async (data: { output: string }): Promise<unknown> =>
  evaluatePlayerScript(data.output);
