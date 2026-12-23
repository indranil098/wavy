import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, "..");

// The landing page has no bundler, so the nav island ships as one checked-in
// file. Run this after editing web/src/nav.jsx:
//   node web/src/build.mjs
await build({
  entryPoints: [resolve(here, "nav.jsx")],
  outfile: resolve(web, "assets/nav.js"),
  bundle: true,
  minify: true,
  format: "iife",
  jsx: "automatic",
  target: "es2020",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  logLevel: "warning",
});

console.log("nav.js written");
